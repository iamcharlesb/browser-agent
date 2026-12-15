/** Exact source preservation for reports derived from an operator-assigned CSV. */
import {readFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {csvRows} from './researchProgress';
import {resolveWorkspacePath} from './workspacePaths';
import {isPrivateWorkspacePath} from './workspaceCode';
import {envInteger} from './runtimeConfig';
export interface ResearchDerivationFiles {source:string;outputs:{path:string;requireAll?:boolean}[];references?:string[]}
const urls=(text:string)=>Array.from(text.matchAll(/https?:\/\/[^\s<>"'`|]+/g),m=>m[0].replace(/[.,;:)\]}>]+$/,''));
const identity=(value:string)=>value.trim().replace(/^(?:u\/|@)/i,'').toLowerCase();
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
export function parseResearchDerivation(value:unknown):ResearchDerivationFiles {
 const v=value as ResearchDerivationFiles;
 const safe=(p:unknown)=>typeof p==='string'&&/^artifacts\/[a-z0-9_./-]+\.(?:csv|md|txt)$/i.test(p)&&!p.split('/').includes('..')&&!isPrivateWorkspacePath(p);
 if(!v||!safe(v.source)||!v.source.endsWith('.csv')||!Array.isArray(v.outputs)||!v.outputs.length||v.outputs.length>8||v.outputs.some(o=>!o||!safe(o.path)||!/\.(?:csv|md)$/.test(o.path)||o.path===v.source)||new Set(v.outputs.map(o=>o.path)).size!==v.outputs.length||v.references!==undefined&&(!Array.isArray(v.references)||v.references.length>4||v.references.some(p=>!safe(p)||v.outputs.some(o=>o.path===p))))throw new Error('Assign one artifact CSV source, distinct CSV/Markdown outputs and at most four read-only reference files.');
 return {source:v.source,outputs:v.outputs.map(o=>({path:o.path,requireAll:o.requireAll===true})),references:v.references||[]};
}
export function auditResearchDerivation(source:string,derived:string,format:'csv'|'md',references:string[]=[],requireAll=false) {
 const [headers,...rows]=csvRows(source), key=headers?.findIndex(h=>/handle|username/i.test(h))??-1;
 const profile=headers?.findIndex(h=>/profile|^(?:instagram|reddit).*url/i.test(h))??-1;
 const sourceCols=headers?.flatMap((h,i)=>/source|thread/i.test(h)?[i]:[])||[];
 if(key<0||!sourceCols.length)throw new Error('The assigned source needs an identity and source URL columns.');
 const records=new Map(rows.map(row=>[identity(row[key]),{profile:profile<0?'':row[profile],sources:sourceCols.flatMap(i=>urls(row[i]||''))}]));
 const issues:string[]=[];let derivedRows=0;
 if(format==='csv') {
  const [h,...data]=csvRows(derived), k=h?.findIndex(x=>/handle|username/i.test(x))??-1,p=h?.findIndex(x=>/profile/i.test(x))??-1,s=h?.flatMap((x,i)=>/source|thread/i.test(x)?[i]:[])||[];
  if(k<0||p<0||!s.length)issues.push('Derived CSV must retain identity, exact profile and source columns.');
  else {const seen=new Set<string>();for(const row of data){derivedRows++;const id=identity(row[k]||''),r=records.get(id);seen.add(id);
   if(row.length!==h.length){issues.push(`Row ${derivedRows}: malformed CSV shape.`);continue;}
   if(!r){issues.push(`Unknown identity ${id}; copy an exact identity from the assigned source.`);continue;}
   if(r.profile&&row[p]!==r.profile)issues.push(`${id}: profile must be ${r.profile}`);
   const found=s.flatMap(i=>urls(row[i]||''));if(!found.length||found.some(u=>!r.sources.includes(u)))issues.push(`${id}: source must be copied from ${r.sources.join(' , ')}`);
  }if(requireAll)for(const id of records.keys())if(!seen.has(id))issues.push(`Missing source identity ${id}.`);}
 } else {
  const allowed=new Set([...records.values()].flatMap(r=>[r.profile,...r.sources]).concat(references.flatMap(urls)));
  for(const url of new Set(urls(derived)))if(!allowed.has(url))issues.push(`URL is absent from assigned source/reference files: ${url}`);
  for(const line of derived.split('\n')) {
   const profiles=urls(line).filter(u=>/reddit\.com\/user\//i.test(u));
   if(profiles.length!==1)continue;
   const id=identity(new URL(profiles[0]).pathname.split('/')[2]||''),r=records.get(id);
   if(!r)continue;
   const sources=urls(line).filter(u=>/reddit\.com\/r\/[^/]+\/comments\//i.test(u));
   if(sources.some(u=>!r.sources.includes(u)))issues.push(`${id}: report associates a different source; expected ${r.sources.join(' , ')}`);
  }
  if(requireAll)for(const id of records.keys()) {
   const escaped=id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
   if(!new RegExp(`(?:^|[^a-z0-9_.-])(?:u/|@)?${escaped}(?![a-z0-9_.-])`,'i').test(derived))issues.push(`Missing exact source identity ${id}.`);
  }
 }
 return {ok:issues.length===0,sourceRows:rows.length,derivedRows:format==='csv'?derivedRows:undefined,issues:issues.slice(0,40),note:'Checks source preservation, not truth, freshness, prospect quality or community permission.'};
}
export async function researchDerivationHandler(root:string,value:unknown) {
 const files=parseResearchDerivation(value);
 const read=async(path:string)=>{const target=await resolveWorkspacePath(root,path);const info=await stat(target);if(!info.isFile()||info.size>envInteger('BROWSER_AGENT_DERIVATION_MAX_BYTES',262144,1000,1000000))throw new Error('Assigned derivation file exceeds the regular-file size limit.');return readFile(target,'utf8');};
 const source=await read(files.source),sourceHash=hash(source),references=await Promise.all((files.references||[]).map(read));
 return async(input:Record<string,unknown>={})=>{
  try {
   if(hash(await read(files.source))!==sourceHash)throw new Error('Assigned source changed after the run started; preserve it and obtain a newly reviewed source snapshot.');
   const requested=typeof input.path==='string'?files.outputs.filter(o=>o.path===input.path):files.outputs;
   if(!requested.length)throw new Error('This output is not assigned to the source-preservation check.');
   const checks=await Promise.all(requested.map(async o=>({path:o.path,...auditResearchDerivation(source,await read(o.path),o.path.endsWith('.csv')?'csv':'md',references,o.requireAll)})));
   return {ok:checks.every(c=>c.ok),message:JSON.stringify({source:files.source,sourceHash,checks})};
  }catch(error){return {ok:false,message:`Source preservation check failed: ${(error as Error).message}`};}
 };
}
