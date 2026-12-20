import {envFlag, envInteger} from './runtimeConfig';
export interface CollectionReceipt { path: string; count: number; rows: number; duplicates: number; missingSources: number; confirmedFollowKeys?: string[]; checkpointedFollowHandles?: string[]; kind?: "follow-log" }

/** Count actual CSV records, including quoted commas, escaped quotes and multiline fields. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i=0;i<source.length;i++) {
    const ch=source[i];
    if (ch === '"') {
      if (quoted && source[i+1] === '"') { cell+='"'; i++; }
      else if (quoted || !cell) quoted=!quoted;
      else cell+=ch;
    } else if (!quoted && (ch === ',' || ch === '\n' || ch === '\r')) {
      row.push(cell); cell="";
      if (ch!==',') { if(row.some(value=>value.trim())) rows.push(row); row=[]; if(ch==='\r'&&source[i+1]==='\n')i++; }
    } else cell+=ch;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  row.push(cell); if(row.some(value=>value.trim()))rows.push(row);
  return rows;
}

/** CSV mutations must retain the declared table shape before touching the old file. */
export function validateCsvShape(content:string,path:string):void {
  if(!/\.csv$/i.test(path))return;
  const [headers,...rows]=csvRows(content);if(!headers)return;
  const bad=rows.findIndex(row=>row.length!==headers.length);
  if(bad>=0)throw new Error(`CSV row ${bad+2} has ${rows[bad].length} columns; expected ${headers.length}: ${headers.join(', ')}. Preserve record line breaks and every column; use empty cells for unused fields.`);
}

function webUrl(value: string): boolean {
  try {const url=new URL(value.trim());return /^https?:$/.test(url.protocol)&&!url.username&&!url.password;}
  catch {return false;}
}

export function collectionReceipt(content: string, path: string): CollectionReceipt | undefined {
  if (!/\.csv$/i.test(path)) return undefined;
  const [headers,...rows]=csvRows(content);
  if(!headers)return undefined;
  const keyIndex=headers.findIndex(value=>/handle|username|(?:instagram|reddit).*(?:profile|url)|^(?:instagram|reddit)$/i.test(value));
  const sourceIndices=headers.flatMap((value,index)=>/source|evidence|discovery|thread/i.test(value)?[index]:[]);
  if(keyIndex<0||!sourceIndices.length)return undefined;
  const profilePlatform=rows.flatMap(row=>row.flatMap(value=>{
    try {const url=new URL(value.trim());const host=url.hostname.replace(/^www\./,'').toLowerCase();
      return host==='reddit.com'&&/^\/user\//i.test(url.pathname)?['reddit']:host==='instagram.com'&&/^\/[^/]+\/?$/.test(url.pathname)?['instagram']:[];
    }catch{return [];}
  }));
  const reddit=!/instagram/i.test(headers[keyIndex]+' '+path) && (profilePlatform.includes('reddit') || !profilePlatform.includes('instagram')&&(/reddit|username/i.test(headers[keyIndex]) || rows.some(row=>/^u\//i.test(row[keyIndex]?.trim()||''))));
  const followLog=headers.some(value=>/^observed[_ ]outcome$/i.test(value.trim()));
  const hasSource=(row:string[])=>sourceIndices.some(index=>webUrl(row[index]||'') || followLog&&/^artifacts\/[a-z0-9_./-]+\.csv$/i.test((row[index]||'').trim())&&!row[index].split('/').includes('..'));
  const seen=new Set<string>();let count=0,duplicates=0,missingSources=0;
  for(const row of rows) {
    if(row.length!==headers.length) {missingSources++;continue;}
    let key=row[keyIndex].trim().replace(reddit?/^u\//i:/^@/,'').toLowerCase();
    if(/^https?:/i.test(key)) {
      try {const url=new URL(key);key=reddit&&/^(?:www\.)?reddit\.com$/.test(url.hostname)?url.pathname.match(/^\/user\/([^/]+)\/?$/)?.[1]||'':!reddit&&/^(?:www\.)?instagram\.com$/.test(url.hostname)?url.pathname.replace(/^\/|\/$/g,''):'';}catch {key='';}
    }
    if(!(reddit?/^[a-z0-9_-]{3,20}$/:/^[a-z0-9_][a-z0-9_.]{0,29}$/).test(key)||['p','reel','reels','explore','accounts','stories','username','yourusername','automoderator','deleted'].includes(key))continue;
    if(!hasSource(row)) {missingSources++;continue;}
    if(seen.has(key)){duplicates++;continue;}seen.add(key);count++;
  }
  const statusIndex=headers.findIndex(value=>/^(?:observed[_ ]outcome|follow[_ ]status|status)$/i.test(value.trim()));
  const dateIndex=headers.findIndex(value=>/^(?:follow[_ ]date|date)$/i.test(value.trim()));
  const confirmedFollowKeys=statusIndex<0||dateIndex<0?undefined:rows.flatMap(row=>{
    const handle=row[keyIndex]?.trim().replace(/^@/,'').toLowerCase();
    const status=row[statusIndex]?.trim();
    const date=row[dateIndex]?.trim();
    return row.length===headers.length && hasSource(row) && /^[a-z0-9_][a-z0-9_.]{0,29}$/.test(handle||'') && /^(?:Following|Requested)(?: confirmed)?$/i.test(status||'') && /^\d{4}-\d{2}-\d{2}$/.test(date||'')?[date+':'+handle]:[];
  });
  return {path,count,rows:rows.length,duplicates,missingSources,...(followLog?{kind:'follow-log' as const,checkpointedFollowHandles:rows.filter(row=>row.length===headers.length&&hasSource(row)).map(row=>row[keyIndex]?.trim().replace(/^@/,'').toLowerCase()).filter(handle=>/^[a-z0-9_][a-z0-9_.]{0,29}$/.test(handle||''))}:{}),...(confirmedFollowKeys?{confirmedFollowKeys}: {})};
}

export function receiptSummary(receipt?: CollectionReceipt): string {
  if(receipt?.kind==='follow-log')return `\nSaved follow-log audit: ${receipt.rows} records; ${receipt.count} unique handles; ${receipt.duplicates} duplicate records; ${receipt.missingSources} records missing valid provenance or column shape; ${new Set(receipt.confirmedFollowKeys||[]).size} dated Following/Requested entries. A referenced source CSV is valid log provenance. This is not independent verification of persisted Instagram state.`;
  return receipt?`\nSaved CSV audit: ${receipt.rows} rows; ${receipt.count} unique handles with HTTP source URLs; ${receipt.duplicates} duplicates; ${receipt.missingSources} missing source/shape. ${receipt.confirmedFollowKeys?new Set(receipt.confirmedFollowKeys).size+' dated Following/Requested log entries. ':''}Structural accounting only; not independent live-profile verification.`:'';
}

export function requestedFollowTarget(request:string):number|undefined {
  if(/\b(?:do not|don't|never) follow\b|\b(?:draft|prepare|plan) (?:only|a daily|a schedule)\b/i.test(request))return undefined;
  const match=request.match(/\b(?:follow|until)\s+(?:(?:another|additional)\s+)?(\d+)\s+(?:(?:new|eligible|local|home[- ]service|business|instagram|more|additional)\s+)*(?:accounts?|handles?|profiles?|business(?:es)?|follows?)\b/i)
    || request.match(/\bfollow\s+(?:(?:another|additional)\s+)?(\d+)\s+more(?=\s*(?:[.!?,;]|$|now\b|please\b))/i);
  const value=Number(match?.[1]);return Number.isSafeInteger(value)&&value>0?value:undefined;
}
export function requestsAdditionalFollows(request:string):boolean {
  return requestedFollowTarget(request)!==undefined && /\bfollow\s+(?:(?:another|additional)\s+\d+|\d+\s+(?:more|additional))\b/i.test(request);
}

/** Restrict the numeric contract to explicit collection requests, not dates or status questions. */
export function requestedCollectionTarget(request: string): number | undefined {
  if(!/\b(?:instagram|reddit|handles|usernames)\b/i.test(request))return undefined;
  if(!/\b(?:find|collect|research|looking|list|gather|compile|get|give)\b/i.test(request)||/\b(?:how many|why did|explain why)\b/i.test(request))return undefined;
  const matches=[...request.matchAll(/\b([1-9][\d,]*)\s+(?:(?:unique|distinct|public|local|sourced|verified|business|instagram|reddit)\s+)*(?:handles|usernames|leads|accounts|profiles)\b/gi)];
  const value=Number(matches.at(-1)?.[1].replace(/,/g,''));
  return Number.isSafeInteger(value)&&value>0?value:undefined;
}

export class ResearchProgress {
  readonly target?: number;
  readonly followTarget?:number;
  readonly additionalFollows:boolean;
  private followBaseline?:Set<string>;
  private followBaselineLog?:string;
  private readonly today=new Date().toISOString().slice(0,10);
  private readonly receipts=new Map<string,CollectionReceipt>();
  private discoveryCalls=0;
  constructor(request: string){this.target=requestedCollectionTarget(request);this.followTarget=requestedFollowTarget(request);this.additionalFollows=requestsAdditionalFollows(request);}
  record(receipt?:CollectionReceipt, establishBaseline=true):void{
    if(this.additionalFollows&&establishBaseline&&this.followBaseline===undefined&&receipt?.kind==='follow-log'&&receipt.confirmedFollowKeys!==undefined){this.followBaseline=new Set(receipt.checkpointedFollowHandles||receipt.confirmedFollowKeys.map(key=>key.slice(key.indexOf(':')+1)));this.followBaselineLog=receipt.path;}
    const before=this.best()?.count||0;
    if(receipt)this.receipts.set(receipt.path,receipt);
    if((this.best()?.count||0)>before)this.discoveryCalls=0;
  }
  private followCount():number {
    const receipts=[...this.receipts.values()];
    if(this.additionalFollows) {
      const current=new Set(receipts.filter(r=>r.kind==='follow-log'&&r.path===this.followBaselineLog).flatMap(r=>r.confirmedFollowKeys||[]).map(key=>key.slice(key.indexOf(':')+1)));
      return [...current].filter(key=>this.followBaseline&&!this.followBaseline.has(key)).length;
    }
    return new Set(receipts.flatMap(r=>r.confirmedFollowKeys||[]).filter(key=>key.startsWith(this.today+':'))).size;
  }
  followActionIssue():string|null {
    if(!this.additionalFollows)return null;
    if(this.followBaseline===undefined)return 'Read the authoritative outcome log before any additional follow action, so previously completed accounts establish the baseline.';
    if(this.followCount()>=(this.followTarget||0))return 'The additional follow target is already met. Verify and report the saved outcomes before further actions.';
    return null;
  }
  admitDiscovery(weight=1):string|null {
    if(!this.target || envFlag("BROWSER_AGENT_UNINTERRUPTED"))return null;
    const limit=envInteger('BROWSER_AGENT_RESEARCH_CHECKPOINT_TOOLS',12,1,100);
    if(this.discoveryCalls+weight>limit)return this.checkpoint()+' Discovery checkpoint due. Verify already discovered sources with fetch_url or the live browser, extract canonical profile links, and save increased consolidated CSV progress before more broad searches. Rewriting the same count does not reset this checkpoint. If the sources are genuinely blocked, preserve the partial result and report the limitation.';
    this.discoveryCalls+=weight;return null;
  }
  best():CollectionReceipt|undefined{return [...this.receipts.values()].filter(receipt=>receipt.kind!=='follow-log').sort((a,b)=>b.count-a.count)[0];}
  progressKey():string {
    return JSON.stringify([this.best()?.count || 0, this.followCount()]);
  }
  checkpoint():string {
    if(!this.target && this.followTarget) {
      if(this.additionalFollows) return this.followBaseline===undefined
        ? `Additional follow target: ${this.followTarget}. Baseline is unverified; read the authoritative outcome log before acting. Earlier confirmations cannot count toward this new request.`
        : `Additional follow target: ${this.followTarget}; newly confirmed identities since this run's audited baseline: ${this.followCount()}/${this.followTarget}. Baseline contains ${this.followBaseline.size} previously checkpointed identities; do not count or repeat their actions.`;
      if(![...this.receipts.values()].some(receipt=>receipt.confirmedFollowKeys!==undefined))return `Follow target: ${this.followTarget}. No audited outcome-log receipt yet; the actual count is unverified, not zero. Read the saved log with workspace_file read or instagram_batch next before finishing.`;
      const keys=new Set([...this.receipts.values()].flatMap(receipt=>receipt.confirmedFollowKeys||[]).filter(key=>key.startsWith(this.today+':')));
      return `Follow target: ${this.followTarget}; today's dated confirmed Following/Requested log entries: ${keys.size}/${this.followTarget}. Log entries must reflect observed state, never clicks alone. Existing follows and skipped accounts do not count. UTC log date: ${this.today}.`;
    }
    if(!this.target)return '';
    const best=this.best();
    return `Collection target: ${this.target} unique sourced handles. Saved: ${best?.count||0}/${this.target}${best?` in ${best.path} (${best.duplicates} duplicates excluded; ${best.missingSources} rows missing valid source/shape)`:'. No counted CSV checkpoint yet'}. This count checks file rows and source links, not live profile status, ownership or service-area accuracy.`;
  }
  incomplete():string|null {
    if(this.followTarget && !this.target) {
      if((!this.additionalFollows||this.followBaseline!==undefined)&&this.followCount()>=this.followTarget)return null;
      return this.checkpoint()+' The batch is incomplete. Read the checkpoint and inspect later candidates after skips. Continue only within the existing authorization and limits. Stop on a real restriction, exhausted list, user cancellation or run budget; preserve the log and report the actual remaining count and blocker. Never label a partial batch complete or repeat an uncertain action.';
    }
    if(!this.target||(this.best()?.count||0)>=this.target)return null;
    return this.checkpoint()+" The requested collection is incomplete. Continue with a city-by-service query matrix, use research_batch to search/read official business websites and local directories, follow their published profile links, deduplicate and save a consolidated CSV checkpoint. Do not substitute a shortlist or mark research complete because a few searches repeat. If the configured run budget or an observed blocker stops the work, preserve the partial file and report the exact count, remaining target and blocker as incomplete.";
  }
}
