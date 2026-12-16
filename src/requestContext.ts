import {contextCharacters, type ContextMessage} from "./contextBudget";

/** Sliding window of complete tool batches. Never splits calls from results or drops the initial task. */
export function retainToolRounds(items: ContextMessage[], keep: number) {
  if (!Number.isSafeInteger(keep) || keep < 1) throw new Error("Retained tool rounds must be positive.");
  const before=contextCharacters(items), starts:number[]=[];
  let sawResult=false;
  for(let i=0;i<items.length;i++) {
    const item=items[i];
    const call=item.type==='function_call' || item.role==='assistant' && Array.isArray(item.tool_calls) && item.tool_calls.length>0;
    if(call && (!starts.length || sawResult)) {
      let start=i;
      // Responses reasoning belongs to its tool batch and must travel with it.
      while(start>0 && items[start-1].type==='reasoning')start--;
      starts.push(start);sawResult=false;
    }
    if(item.type==='function_call_output' || item.role==='tool')sawResult=true;
  }
  if(starts.length<=keep)return {removedMessages:0,before,after:before};
  const start=starts[0],end=starts[starts.length-keep];
  const working=items.filter((item,i)=>i<start || i>=end || item.role==='system');
  const removedMessages=items.length-working.length;
  items.splice(0,items.length,...working);
  return {removedMessages,before,after:contextCharacters(items)};
}

/** Deterministic query-focused excerpts; the original page remains available through read tools. */
export function focusedPageText(text:string,query:string,maxCharacters:number):string {
  if(text.length<=maxCharacters)return text;
  const lines=text.split(/\n/),terms=new Set(query.toLowerCase().match(/[a-z0-9_]{3,}/g)||[]);
  const selected=new Set<number>();
  // Identity, action outcomes and blocking evidence must survive relevance ranking.
  const critical=/signed.?in|logged.?in|account|following|requested|captcha|challenge|restrict|denied|log.?in|payment|error|permission|not authorized|\[Detected Stats:/i;
  lines.forEach((line,i)=>{if(i<3 || i>=lines.length-2 || critical.test(line))selected.add(i);});
  let used=[...selected].reduce((n,i)=>n+lines[i].length+1,0);
  const ranked=lines.map((line,i)=>({i,score:[...new Set(line.toLowerCase().match(/[a-z0-9_]{3,}/g)||[])].filter(term=>terms.has(term)).length})).sort((a,b)=>b.score-a.score||a.i-b.i);
  for(const {i,score} of ranked) {
    if(!score || selected.has(i))continue;
    const addition=lines[i].length+1;
    if(used+addition<=maxCharacters){selected.add(i);used+=addition;}
  }
  const excerpt=[...selected].sort((a,b)=>a-b).map(i=>lines[i]).join("\n");
  // Pathological single-line pages have no useful paragraph boundaries. Keep a marked head/tail.
  if(excerpt.length>=text.length) {
    if(lines.some(line=>critical.test(line)))return text;
    const half=Math.max(1,Math.floor(maxCharacters/2));
    return text.slice(0,half)+"\n[page excerpt; read full page data if needed]\n"+text.slice(-half);
  }
  return excerpt+"\n[query-focused page excerpt; read full page data if needed]";
}
