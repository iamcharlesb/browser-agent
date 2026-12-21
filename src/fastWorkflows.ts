import {randomUUID} from "node:crypto";
import {mkdir,readFile,readdir,stat,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {artifactUrlFor} from "./apiContract";
import {currentBrowserRequest, VISIT_AND_FOLLOW_GROUP} from "./browserIntent";
import {collectionReceipt,csvRows,validateCsvShape} from "./researchProgress";
import {envInteger} from "./runtimeConfig";
import {fetchUrlText, serperSearchConfig, serperWebSearch} from "./webResearch";
import {publicInstagramResearchQuery} from "./instagramQueue";
import {publicSearchHits,runCalculation,WORKSPACE_ROOT} from "./agentTools";
import {resolveWorkspacePath} from "./workspacePaths";
import {isPrivateWorkspacePath} from "./workspaceCode";
import {pausedRunTask} from "./runEconomy";

const trades = {
  electrician:/\b(?:electricians?|electrical)\b/i, plumber:/\b(?:plumbers?|plumbing)\b/i,
  roofing:/\b(?:roofers?|roofing)\b/i, hvac:/\b(?:hvac|heating|air conditioning)\b/i,
  cleaning:/\b(?:cleaners?|cleaning|maid)\b/i, landscaping:/\b(?:landscap(?:ing|ers?|e)|gardening)\b/i,
  painting:/\b(?:paint(?:ing|ers?))\b/i, handyman:/\b(?:handyman|handymen|home repair)\b/i,
  remodeling:/\b(?:remodeling|renovations?|general contractors?)\b/i,
  solar:/\bsolar\b/i, "pest control":/\bpest control\b/i, flooring:/\bflooring\b/i
};
const bay = /\b(?:san francisco bay area|bay area|san jos[eé]|oakland|san francisco|fremont|berkeley|sunnyvale|santa clara|cupertino|palo alto|milpitas|hayward|san mateo|silicon valley|mountain view|campbell|los gatos)\b/i;
function tradeOf(text:string): keyof typeof trades | undefined {
  return (Object.keys(trades) as Array<keyof typeof trades>).find(trade=>trades[trade].test(text));
}
type Plan = {kind:"leads";count:number;area:string;trade?:string;save:boolean;savedOnly:boolean; excludedHandles?:Set<string>; officialDesign?:boolean};
type DispatchLead = {
  id:string; city:string; emergency:boolean; minutes:number; probability:number; margin:number;
};
type DispatchPlan = {kind:"dispatch"; count:number; minutes:number; city:string; leads:DispatchLead[]};
type CsvAuditPlan = {kind:"csv_audit"; path:string; trade:keyof typeof trades; city:string};
type ConversionComparison = {
  kind: "conversion_comparison";
  includeRelativeLift: boolean;
  first: { conversions: number; visits: number };
  second: { conversions: number; visits: number };
};
type Workflow = Plan | DispatchPlan | CsvAuditPlan | ConversionComparison | {kind:"sf_junk_hauler_count"} | {kind:"instagram_campaign"; followRequested?:true} | {kind:"reddit_campaign"; topic?:"sewer bids"} | {kind:"calculate";expression:string};
type Row = {handle:string;service:string;area:string;source:string;origin:string};

// Recognize requests whose constraints and required outputs are fully represented in the plan.
function dispatchPlan(text: string): DispatchPlan | undefined {
  const request = /^(?:solve this dispatch problem using only the data below\. Read-only\. )?Pick exactly (\d+|one|two|three|four|five|six|seven|eight|nine|ten) leads(?: by \d{1,2}(?::\d\d)? [ap]\.m\.)? to maximize expected gross margin\. You have (\d+) minutes total\. Include at least one ([A-Za-z ]+) lead and at least one emergency\. Expected gross margin = probability [×*] gross margin\. (.+?) Give the chosen leads, total minutes, expected margin, and the best feasible alternative\. Show the arithmetic\. Do not browse, contact anyone, or write files\.$/i.exec(text);
  if (!request) return;
  const words = ["","one","two","three","four","five","six","seven","eight","nine","ten"];
  const count = Number(request[1]) || words.indexOf(request[1].toLowerCase());
  const minutes = Number(request[2]);
  const leads: DispatchLead[] = [];
  for (const entry of request[4].split(/\.\s+(?=[A-Za-z]:)/)) {
    const row = /^([A-Za-z]): ([A-Za-z ]+) (emergency|routine), (\d+) minutes, (0(?:\.\d{1,6})?|1(?:\.0{1,6})?), \$([\d,]+(?:\.\d{1,2})?)\.?$/i.exec(entry);
    if (!row) return;
    const margin = Number(row[6].replace(/,/g,""));
    const duration = Number(row[4]);
    if (margin > 1_000_000 || duration < 1 || duration > 100_000) return;
    leads.push({id:row[1].toUpperCase(),city:row[2],emergency:row[3].toLowerCase()==="emergency",
      minutes:duration,probability:Number(row[5]),margin});
  }
  if (leads.length > 20 || count < 1 || count > leads.length || minutes < 1 || minutes > 100_000 ||
      new Set(leads.map(lead=>lead.id)).size !== leads.length) return;
  return {kind:"dispatch",count,minutes,city:request[3],leads};
}

function csvAuditPlan(text: string): CsvAuditPlan | undefined {
  const match = /^(?:independent of the dispatch assignment\. )?Open the existing workspace file (artifacts\/[\w/-]+\.csv) using a read-only file tool\. Audit this exact CSV\. Count total data rows and unique Instagram handles, list only the ([A-Za-z][A-Za-z -]*) businesses whose base field explicitly includes ([A-Za-z][A-Za-z ]+), and for each give its business name, handle, and source URL from the file\. (?:A business listed only in [A-Za-z ]+ should be excluded\. )?Report duplicate handles or say zero if verified\. Do not browse, follow anyone, or modify files\. If you cannot read the file, say so\.$/i.exec(text);
  if (!match || !/^[a-z]+(?:[ -][a-z]+)*$/i.test(match[3])) return;
  const trade = tradeOf(match[2]);
  if (!trade || trades[trade].exec(match[2])?.[0] !== match[2]) return;
  return {kind:"csv_audit",path:match[1],trade,city:match[3]};
}

function solveDispatch(plan: DispatchPlan) {
  type Choice = {ids:string; minutes:number; margin:number};
  let best: Choice[] = [], alternatives: Choice[] = [];
  function visit(index:number, chosen:DispatchLead[], minutes:number, margin:number, city:boolean, emergency:boolean) {
    if (minutes > plan.minutes) return;
    if (chosen.length === plan.count) {
      if (!city || !emergency) return;
      const choice = {ids:chosen.map(row=>row.id).join(", "),minutes,margin};
      if (!best.length || margin > best[0].margin) {
        alternatives = best;
        best = [choice];
      } else if (margin === best[0].margin) best.push(choice);
      else if (!alternatives.length || margin > alternatives[0].margin) alternatives = [choice];
      else if (margin === alternatives[0].margin) alternatives.push(choice);
      return;
    }
    for (let next=index; next<=plan.leads.length-(plan.count-chosen.length); next++) {
      const lead = plan.leads[next];
      // Compare in integer microcents so decimal probabilities preserve exact ties.
      visit(next+1,[...chosen,lead],minutes+lead.minutes,
        margin+Math.round(lead.probability*1e6)*Math.round(lead.margin*100),
        city||lead.city.toLowerCase()===plan.city.toLowerCase(),emergency||lead.emergency);
    }
  }
  visit(0,[],0,0,false,false);
  if (!best.length) return {success:false,summary:"No combination satisfies all dispatch constraints.",artifactUrl:undefined};
  const formatMoney = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
  const describe = ({ids,minutes,margin}:Choice) => {
    const arithmetic = ids.split(", ").map(id=>{
      const lead = plan.leads.find(row=>row.id===id)!;
      return lead.probability + " × " + formatMoney.format(lead.margin);
    }).join(" + ");
    return ids + " · " + minutes + " minutes · " + arithmetic + " = **" + formatMoney.format(margin/1e8) + "**";
  };
  const options = [...best.slice(1),...alternatives.filter(()=>best.length===1)];
  return {success:true,summary:["Best plan — "+describe(best[0]),
    ...(options.length ? ["Best feasible alternatives",...options.map(option=>"- "+describe(option))] : ["No feasible alternative."])].join("\n\n"),artifactUrl:undefined};
}

async function auditCsv(plan: CsvAuditPlan, signal: AbortSignal, workspace: string) {
  try {
    if (isPrivateWorkspacePath(plan.path)) throw Error("Private path");
    const path = await resolveWorkspacePath(workspace,plan.path);
    const info = await stat(path);
    if (!info.isFile() || info.size > 2_000_000) throw Error("Unsupported CSV size");
    const contents = await readFile(path,{encoding:"utf8",signal});
    validateCsvShape(contents,path);
    const [header,...rows] = csvRows(contents);
    const columns = header?.map(col=>col.trim().toLowerCase()) || [];
    const indexes = ["business","instagram_handle","service","base_city_or_area","source_url"].map(col=>columns.indexOf(col));
    if (indexes.some(index=>index<0)) throw Error("Unsupported CSV columns");
    const counts = new Map<string,number>();
    const matches: string[] = [];
    const city = new RegExp("\\b"+plan.city+"\\b","i");
    for (const row of rows) {
      const [business,rawHandle,service,base,source] = indexes.map(index=>row[index].trim());
      const handle = rawHandle.replace(/^@/,"").toLowerCase();
      if (!/^[a-z0-9_][a-z0-9_.]{0,29}$/.test(handle)) throw Error("Invalid Instagram handle");
      counts.set(handle,(counts.get(handle)||0)+1);
      if (!trades[plan.trade].test(service) || !city.test(base)) continue;
      const name = business.replace(/[\r\n]+/g," ").replace(/[\\[\]<>]/g,"\\$&");
      matches.push("- "+name+" · @"+handle+" · "+source.replace(/\s+/g," "));
    }
    const duplicates = [...counts].filter(([,count])=>count>1).map(([handle,count])=>"@"+handle+" ("+count+" rows)");
    return {success:true,summary:[
      "**"+rows.length+" data rows · "+counts.size+" unique Instagram handles · "+duplicates.length+" duplicate handles**",
      ...(duplicates.length?["Duplicates — "+duplicates.join(", ")]:[]),
      matches.length+" matching businesses with "+plan.city+" in the base field.",
      ...matches
    ].join("\n\n"),artifactUrl:undefined};
  } catch {
    signal.throwIfAborted();
    return {success:false,summary:"I couldn't audit the named CSV. Check that it exists in the workspace and has the expected business, service, city, Instagram handle, and source columns.",artifactUrl:undefined};
  }
}

const conversionComparisonRequest = /^(?:please )?(?:for a (?:private )?benchmark, )?(?:use (?:the )?calculate(?: tool)? to )?compare (\d[\d,]*) (bookings?|conversions?) (?:from|out of) (\d[\d,]*) (visits?|sessions?) (?:with|to|versus|vs\.?) (\d[\d,]*) (bookings?|conversions?) (?:from|out of) (\d[\d,]*) (visits?|sessions?)(?:[.!?] (?:calculate|reply with|give|report) both conversion rates(?: and the difference in percentage points|, (?:the )?(?:signed )?percentage-point (?:change|increase|difference), and (?:the )?relative lift))?(?:[.!?] use no other tools(?: and do not access the browser)?|[.!?] do not browse)?[.!?]?$/i;

function conversionComparisonPlan(request: string): ConversionComparison | undefined {
  const match = conversionComparisonRequest.exec(request);
  if (!match) return;
  const unit = (value: string) => value.toLowerCase().replace(/s$/, "");
  if (unit(match[2]) !== unit(match[6]) || unit(match[4]) !== unit(match[8])) return;
  const number = (value: string) => /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value) ? Number(value.replaceAll(",", "")) : NaN;
  const [firstConversions, firstVisits, secondConversions, secondVisits] = [match[1],match[3],match[5],match[7]].map(number);
  if (![firstConversions, firstVisits, secondConversions, secondVisits].every(Number.isSafeInteger)) return;
  return {
    kind: "conversion_comparison",
    includeRelativeLift: /\brelative lift\b/i.test(request),
    first: { conversions: firstConversions, visits: firstVisits },
    second: { conversions: secondConversions, visits: secondVisits }
  };
}

function compareConversionRates({ first, second, includeRelativeLift }: ConversionComparison) {
  if (!first.visits || !second.visits || first.conversions > first.visits || second.conversions > second.visits) {
    return { success:false, summary:"Each conversion rate needs a positive number of visits or sessions and a conversion count that does not exceed it.", artifactUrl:undefined };
  }
  const formatter = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });
  const firstRate = formatter.format(first.conversions / first.visits * 100);
  const secondRate = formatter.format(second.conversions / second.visits * 100);
  // Compute the signed difference before rounding either displayed rate.
  const change = BigInt(second.conversions) * BigInt(first.visits) - BigInt(first.conversions) * BigInt(second.visits);
  const points = Math.abs(Number(change) / (first.visits * second.visits) * 100);
  const direction = change === 0n ? "unchanged" : change > 0n ? "higher" : "lower";
  const comparison = change === 0n ? "unchanged (0 percentage points)" :
    formatter.format(points) + (points === 1 ? " percentage point " : " percentage points ") + direction;
  const summary = "The conversion rate went from **" + firstRate + "%** to **" + secondRate +
    "%**. The second rate is **" + comparison + "**.";
  if (!includeRelativeLift) return {success:true, summary, artifactUrl:undefined};
  const signed = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6, signDisplay: "exceptZero" });
  const relative = first.conversions ? signed.format(Number(change) / (first.conversions * second.visits) * 100) + "%" : "undefined with a zero starting rate";
  return {success:true, summary: summary + " Relative lift was **" + relative + "**.", artifactUrl:undefined};
}

const sfJunkHaulerCountRequest = /^(?:please )?(?:(?:find(?: out)?|count|tell me) )?how many (?:junk[ -](?:haul(?:ing)?|removal)|junk removal and hauling) (?:companies|businesses|providers|services)(?: are there| are based| are registered)? (?:in|within) (?:san francisco|sf|sfo)[.!?]?$/i;
const sfBusinessRegistry = "https://data.sf.gov/Economy-and-Community/Registered-Business-Locations-San-Francisco/g8m3-pdis";

async function countRegisteredJunkHaulers(signal: AbortSignal) {
  const query = new URLSearchParams({
    $select: "count(distinct certificate_number) as companies",
    $where: [
      "upper(city) = 'SAN FRANCISCO'", "state = 'CA'",
      "dba_end_date IS NULL", "location_end_date IS NULL", "administratively_closed IS NULL",
      "upper(dba_name) LIKE '%JUNK%'",
      "(upper(dba_name) LIKE '%HAUL%' OR upper(dba_name) LIKE '%REMOVAL%' OR upper(dba_name) LIKE '%CLEANOUT%')"
    ].join(" AND ")
  });
  const source = "[DataSF business register](" + sfBusinessRegistry + ")";
  try {
    const response = await fetch("https://data.sfgov.org/resource/g8m3-pdis.json?" + query,
      { signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]) });
    if (!response.ok) throw new Error("Registry HTTP " + response.status);
    const rows: unknown = await response.json();
    const value = Array.isArray(rows) && rows.length === 1 ? rows[0]?.companies : undefined;
    if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new Error("Invalid registry count");
    }
    const count = Number(value);
    return { success:true, artifactUrl:undefined, summary:
      "**" + count + (count === 1 ? " active registered business" : " active registered businesses") +
      "** matched the junk-hauling name filter in San Francisco. " +
      "I counted distinct business accounts with a San Francisco address and a trade name containing “junk” plus “hauling,” “removal,” or “cleanout.” " +
      "Companies with other trade names or based outside the city may also serve San Francisco. " + source };
  } catch {
    signal.throwIfAborted();
    return { success:false, artifactUrl:undefined, summary:
      "I couldn't verify the count from San Francisco’s business registry on this attempt. " + source };
  }
}

const campaignFollowRequest = /^(?:please |better )?find (?:some )?(?:new )?15 (?:new )?(?:(?:bay area )?home[ -]services? (?:instagram )?profiles?|(?:instagram )?profiles? (?:for )?home[ -]services?) (?:and|then) follow them(?: on instagram)?(?: today)?(?: (?:from|in|form) (?:the )?bay area)?(?: today)?[.!?]?$/i;

// This campaign source only supports preparing a review batch. Leave other
// compound actions and requests with custom constraints to the regular agent.
const moreBusinesses = /^(?:(?:find|get|show me|give me) )?(?:another ([1-9]\d?)|([1-9]\d?) more) (?:businesses|companies|instagram (?:accounts|handles|profiles))(?: (?:please|pls))?[.!?]*$/i;
const landscapeDesignEvidence = /\b(?:landscape (?:and garden )?design|landscape architect(?:ure|s)?|design[- ]build landscape)\b/i;

function moreBusinessPlan(request: string, history: Array<{role:string;text:string}>): Plan | undefined {
  const continuation = moreBusinesses.exec(request);
  if (!continuation) return;
  const count = Number(continuation[1] || continuation[2]);
  if (count > envInteger("BROWSER_AGENT_FAST_LEADS",30,1,99)) return;
  const excludedHandles = new Set<string>();
  for (const turn of [...history].reverse()) {
    if (turn.role === "agent") {
      for (const match of turn.text.matchAll(/(?:^|[^\w@])@([a-z0-9_.]{1,30})(?![\w.-])/gi)) {
        excludedHandles.add(match[1].toLowerCase().replace(/\.+$/, ""));
      }
      continue;
    }
    if (turn.role !== "user") continue;
    const prior = currentBrowserRequest(turn.text);
    if (moreBusinesses.test(prior) || VISIT_AND_FOLLOW_GROUP.test(prior)) continue;
    if (!excludedHandles.size || turn.text.includes("USER ATTACHMENTS")) return;
    const original = fastPlan(prior);
    if (original?.kind === "leads") return {...original,count,save:false,excludedHandles};
    // Keep first-party service and profile verification for this research scope.
    const area = /^(?:find|list|identify|get) \d+ landscape design (?:companies|businesses|firms) in (san jose|san francisco|oakland)(?:, california)?\b/i.exec(prior)?.[1]?.toLowerCase();
    if (area && publicInstagramResearchQuery(prior) && !/\b(?:only|exclude|without|except|licensed|ratings?|followers?|budget|save|csv)\b/i.test(prior)) {
      return {kind:"leads",count,area,trade:"landscaping",save:false,savedOnly:false,excludedHandles,officialDesign:true};
    }
    return;
  }
}

export function fastPlan(task:string, history: Array<{role:string;text:string}> = []):Workflow|undefined {
  if (task.includes("USER ATTACHMENTS") || task.startsWith("Continue the interrupted task")) return;
  const request = currentBrowserRequest(task).replace(/^Benchmark [A-Z] [—–-] /i,"").replace(/\s+/g," ").trim();
  if (/^Prepare the next Bay Area Instagram campaign review batch[.!]?$/i.test(request)) {
    return {kind:"instagram_campaign"};
  }
  const prior = pausedRunTask(task, history);
  const campaignRequest = prior || request;
  if (!prior?.includes("USER ATTACHMENTS") && /\bbay area\b/i.test(campaignRequest)
      && campaignFollowRequest.test(campaignRequest)) {
    return {kind:"instagram_campaign", followRequested:true};
  }
  const more = moreBusinessPlan(request,history);
  if (more) return more;
  const reddit = /^Prepare the Bay Area Reddit campaign draft(?: about (sewer bids))?[.!]?$/i.exec(request);
  if (reddit) return {kind:"reddit_campaign",...(reddit[1]?{topic:"sewer bids" as const}:{})};
  if (sfJunkHaulerCountRequest.test(request)) return {kind:"sf_junk_hauler_count"};
  const structured = conversionComparisonPlan(request) ?? dispatchPlan(request) ?? csvAuditPlan(request);
  if (structured) return structured;
  const text=currentBrowserRequest(task).toLowerCase().replace(/\s+/g," ").replace(/[.!?]+$/,"").trim();
  const math=/^(?:(?:please )?(?:calculate|compute|what is|what's) )?([\d(). +*/^-]{1,200})$/.exec(text);
  if(math && !/^\d{3}[- ]\d{3}[- ]\d{4}$/.test(text) && /\d/.test(math[1]) && /[+*/^-]/.test(math[1]) && !/^\d{4}-\d\d-\d\d$/.test(math[1]))return {kind:"calculate",expression:math[1]};
  const find=/^(?:please )?(?:find|list|collect|get|research|give me) ([1-9]\d?) (?:unique )?(saved )?(.+?)(,? (?:and )?save (?:them |it )?(?:as |to )?(?:a )?csv| in (?:a )?csv)?$/.exec(text);
  if(!find || Number(find[1])>envInteger("BROWSER_AGENT_FAST_LEADS",30,1,99))return;
  const body=find[3].replace(/home-services?/,"home services");
  const area=body.match(/\b(?:bay area|san jose|san francisco|oakland)\b/)?.[0];
  if(!area || !/\binstagram\b/.test(body))return;
  const service=body.replace(area,"").replace(/\b(?:instagram|handles?|accounts?|profiles?|for|in|on|the|businesses|companies|local|business)\b/g,"").trim().replace(/\s+/g," ");
  const trade=tradeOf(service);
  if(!/^home services?$/.test(service) && !Object.values(trades).some(pattern=>pattern.exec(service)?.[0]===service))return;
  return {kind:"leads",count:Number(find[1]),area,trade,save:!!find[4],savedOnly:!!find[2]};
}

function profile(url:string) {
  const name=/^https:\/\/(?:www\.)?instagram\.com\/([a-z0-9_][a-z0-9_.]{0,29})\/?(?:[?#].*)?$/i.exec(url)?.[1].toLowerCase();
  if(!name || /^(?:p|reels?|stories|accounts|explore|direct|about|help|developer|tv|legal|instagram|business|directory|tags|share)$/.test(name) || name.endsWith(".") || name.includes(".."))return;
  return name;
}

async function savedRows(dir:string,signal:AbortSignal) {
  const rows:Row[]=[];
  const files=await readdir(dir,{withFileTypes:true}).catch(()=>[]);
  for(const file of files.filter(f=>f.isFile() && /^[\w-]*instagram[\w-]*\.csv$/i.test(f.name)).slice(0,20)){
    signal.throwIfAborted();
    try {
      const path=join(dir,file.name);
      if((await stat(path)).size>2_000_000)continue;
      const [headers,...records]=csvRows(await readFile(path,{encoding:"utf8",signal}));
      const fields=headers.map(h=>h.trim().toLowerCase());
      for(const row of records){
        const get=(name:string)=>row[fields.indexOf(name)]?.trim()||"";
        const handle=profile(get("instagram_url"));
        if(!handle || get("instagram_handle").replace(/^@/,"").toLowerCase()!==handle || row.length!==fields.length)continue;
        const source=get("source_url");
        if(!/^https?:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s?#]*)?$/i.test(source))continue;
        rows.push({handle,service:get("service"),area:get("base_city_or_area") || get("area_evidence"),source,origin:"saved"});
      }
    }catch{signal.throwIfAborted();} // Ignore malformed unrelated artifacts.
  }
  return rows;
}

type SavedCandidate = Pick<Row,"handle" | "service" | "area" | "source">;

export async function findSavedInstagramCandidates(request:string,dir:string,signal?:AbortSignal,limit=5):Promise<SavedCandidate[]> {
  const trade=tradeOf(request);
  const area=bay.exec(request)?.[0]?.toLowerCase();
  if(!trade && !area)return [];
  const matches=new Map<string,SavedCandidate>();
  for(const row of await savedRows(dir,signal || new AbortController().signal)){
    const rowTrade=tradeOf(row.service);
    const rowArea=bay.exec(row.area)?.[0];
    if(!rowTrade || !rowArea)continue;
    if(trade && rowTrade!==trade)continue;
    if(area && area!=="bay area" && !new RegExp("\\b"+area.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\b","i").test(row.area))continue;
    if(!matches.has(row.handle))matches.set(row.handle,{handle:row.handle,service:rowTrade,area:rowArea,source:row.source});
    if(matches.size>=limit)break;
  }
  return [...matches.values()];
}

export function landscapeDesignFollowArea(request: string): string | undefined {
  const text = currentBrowserRequest(request).replace(/\bdesignc\s+ompany\b/ig, "design company");
  return /^(?:please )?find (?:me )?(?:a|one) landscape design (?:company|business|firm) in (san jose|san francisco|oakland) (?:and|then) foll?ow (?:them|it)(?: on instagram)?[.!? ]*$/i
    .exec(text)?.[1].toLowerCase();
}

export async function verifiedLandscapeDesignCandidate(
  area: string, dir: string, signal?: AbortSignal, readSource = fetchUrlText
): Promise<SavedCandidate | undefined> {
  const candidates = await findSavedInstagramCandidates("landscape " + area, dir, signal, 4);
  const results = await Promise.allSettled(candidates.map(candidate => readSource(candidate.source, signal)));
  signal?.throwIfAborted();
  return candidates.find((candidate, index) => {
    const result = results[index];
    if (result.status !== "fulfilled") return false;
    const evidence = result.value.toLowerCase();
    const linked = [...evidence.matchAll(/https?:\/\/(?:www\.)?instagram\.com\/[a-z0-9_.]+\/?/g)]
      .some(hit => profile(hit[0]) === candidate.handle);
    return linked && new RegExp("\\b" + area + "\\b", "i").test(evidence)
      && landscapeDesignEvidence.test(evidence);
  });
}

async function prepareInstagramCampaign(dir: string, signal: AbortSignal, followRequested = false) {
  const date = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format();
  const filename = "bay-area-instagram-review-" + date + ".csv";
  const paths = await readdir(dir,{withFileTypes:true});
  const batchFiles = paths.filter(file=>file.isFile() && /^bay-area-instagram-review-\d{4}-\d{2}-\d{2}\.csv$/.test(file.name));
  const read = (path:string) => readFile(path,{encoding:"utf8",signal});
  const summarize = (count:number, reused:boolean) => ({
    success:!followRequested,
    summary:count + "/15 sourced Instagram candidates " + (reused ? "already saved today" : "saved for review") + ". "
      + (followRequested ? "The follow request is incomplete. This run performed 0 follows and did not check live follow status." : "Handles are leads for manual review. No social account actions were taken.")
      + (count < 15 ? " The saved pool has fewer than 15 remaining candidates. Add more independently sourced businesses before expanding the batch." : "")
      + (count ? "\n\n[Open today's review CSV](" + artifactUrlFor(filename) + ")" : ""),
    artifactUrl:count ? artifactUrlFor(filename) : undefined
  });
  if (batchFiles.some(file=>file.name===filename)) {
    const saved = await read(join(dir,filename));
    validateCsvShape(saved, filename);
    const [header, ...rows] = csvRows(saved);
    const handles = new Set(rows.map(([handle, url, , , , source]) =>
      handle === profile(url) && /^https?:\/\/[^\s]+$/i.test(source) ? handle : undefined));
    handles.delete(undefined);
    if (header?.[0] !== "instagram_handle" || handles.size !== rows.length) {
      throw Error("Today's campaign batch contains invalid or duplicate candidates.");
    }
    return summarize(handles.size,true);
  }

  const excluded = new Set<string>();
  for (const file of batchFiles) {
    for (const [handle] of csvRows(await read(join(dir,file.name))).slice(1)) excluded.add(handle.toLowerCase());
  }
  const path = await resolveWorkspacePath(dir,"instagram-research-500/san-jose-home-services-instagram-500.csv");
  const [header,...rows] = csvRows(await read(path));
  const index = ["Instagram handle","Instagram URL","Business / source title","Service category","Nearby areas referenced","Source URL","Follow status"].map(name=>header?.indexOf(name) ?? -1);
  if (index.some(i=>i<0)) throw Error("The Instagram campaign source columns changed.");
  const groups = new Map<string,string[][]>();
  for (const row of rows) {
    const [rawHandle,url,name,service,area,source,status] = index.map(i=>row[i]?.trim()||"");
    const handle = profile(url);
    if (!handle || rawHandle.replace(/^@/,"").toLowerCase()!==handle || excluded.has(handle) || status!=="Pending review" ||
        !name || !service || !area || !/^https?:\/\/[^\s]+$/i.test(source)) continue;
    excluded.add(handle);
    if (!groups.has(service)) groups.set(service,[]);
    groups.get(service)!.push([handle,url,name,service,area,source,"Pending manual review"]);
  }
  const batch:string[][] = [];
  while (batch.length < 15 && [...groups.values()].some(group=>group.length)) {
    for (const group of groups.values()) {
      const item = group.shift();
      if (item) batch.push(item);
      if (batch.length === 15) break;
    }
  }
  if (!batch.length) return summarize(0,false);
  const csv = [
    ["instagram_handle","instagram_url","business","service","area_evidence","source_url","review_status"],
    ...batch
  ].map(row=>row.map(value=>'"'+value.replace(/"/g,'""')+'"').join(",")).join("\n")+"\n";
  const output = join(dir,filename);
  validateCsvShape(csv,output);
  signal.throwIfAborted();
  await writeFile(output,csv,{flag:"wx",mode:0o600});
  if (await read(output) !== csv) throw Error("The saved campaign batch could not be verified.");
  return summarize(batch.length,false);
}

function prepareRedditCampaign(topic?: "sewer bids") {
  const drafts = [
    ["Comparing sewer lateral bids",
      "I'd send each contractor the same checklist. Ask who handles the permit and inspection, whether the quote covers backfill and restoration, and what would trigger a change order. Once the scope lines up, the price comparison is a lot more useful."],
    ["Comparing roofing quotes",
      "I'd ask each roofer to separate the base quote from anything they might find after tear-off. Get the underlayment, flashing, cleanup, and warranty scope in writing. A low quote is hard to compare if it leaves half that list open."],
    ["Choosing between HVAC estimates",
      "I'd compare the equipment and the installation as two separate things. Ask what each quote includes for duct changes, permits, and disposal, then check who handles warranty labor if the first season exposes a problem."],
    ["Planning an electrical project",
      "I'd ask each electrician to break out the work they can price now from anything that depends on inspection. It's worth asking who handles permits and whether patching or repainting is included so the final number is easier to compare."],
    ["Booking cleaning for a move",
      "I'd send the same room list to every cleaner and call out the extras up front, like inside cabinets or the oven. Ask what they'll do if something on that list gets missed. It makes the quote useful even if the bids are different."],
    ["Selecting a landscape designer",
      "I'd ask whether the design fee includes a site visit, a planting plan, and revisions. If the designer also offers installation, ask for the design and build prices separately so you can compare the same deliverables."]
  ];
  const day = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format();
  const index = topic ? 0 : Math.floor(Date.parse(day)/86400000) % drafts.length;
  const [subject,text] = drafts[index];
  const context = topic
    ? "Discussion reference to review: https://www.reddit.com/r/BayAreaRealEstate/comments/1xt97km/just_bought_in_berkeley_are_these_contractor/"
    : "Reusable draft. No thread has been assigned.";
  return {success:true,artifactUrl:undefined,summary:"**Private Reddit draft — "+subject+"**\n\n"+text+"\n\n"+context+
    "\nCheck the thread and community rules before using this draft. No public action was taken."};
}

async function verifyMoreDesigners(plan: Plan, dir: string, signal: AbortSignal, search: typeof publicSearchHits, readSource: typeof fetchUrlText) {
  const deadline = AbortSignal.timeout(7500);
  const lookupSignal = AbortSignal.any([signal,deadline]);
  const found = new Map<string, {title:string;source:string}>();
  const useSource = async (source: string) => {
    const page = await readSource(source, lookupSignal).catch(() => "");
    if (!page || lookupSignal.aborted) return;
    const visible = page.split("\n\nImage candidates",1)[0].split("\n\n").at(-1) || "";
    if (!landscapeDesignEvidence.test(visible) || !visible.toLowerCase().includes(plan.area)) return;
    const links = page.split("Published links (page destinations, not independently verified profiles):\n")[1]?.split("\n\n")[0] || "";
    const handles = [...new Set([...links.matchAll(/https?:\/\/(?:www\.)?instagram\.com\/[^\s]+/gi)].map(match => profile(match[0])).filter(Boolean))];
    const title = page.match(/^Title: (.+)$/m)?.[1]?.replace(/[\[\]*_`]/g,"").trim();
    const actual = page.match(/^URL: (https?:\/\/[^\s]+)$/m)?.[1];
    if (handles.length !== 1 || !title || !actual) return;
    const handle = handles[0]!;
    if (!plan.excludedHandles?.has(handle) && !found.has(handle)) found.set(handle,{title,source:actual});
  };
  const work = (async () => {
    const config = search === publicSearchHits ? serperSearchConfig() : null;
    const query = plan.area + " landscape design company official website Instagram";
    const searchSignal = AbortSignal.any([lookupSignal,AbortSignal.timeout(3500)]);
    const signed = config ? serperWebSearch(query,config,searchSignal).then(output =>
      [...output.matchAll(/\((https?:\/\/[^\s)]+)\)/g)].map(hit=>hit[1])).catch(()=>[]) :
      search(query,searchSignal).then(hits=>hits.map(hit=>hit.href)).catch(()=>[]);
    const saved = (await savedRows(dir,lookupSignal)).filter(row=>row.area.toLowerCase().includes(plan.area)
      && tradeOf(row.service)==="landscaping" && !plan.excludedHandles?.has(row.handle));
    const seen = new Set<string>();
    const candidates = (urls: string[]) => urls.filter(source=>{
      try {
        const url = new URL(source);
        const host = url.hostname.replace(/^www\./,"").toLowerCase();
        if (!/^https?:$/.test(url.protocol) || /(^|\.)(?:instagram|facebook|yelp|houzz|linkedin|reddit|pinterest|youtube|google)\./.test(host) || seen.has(host)) return false;
        seen.add(host);
        return true;
      } catch { return false; }
    });
    const savedChecks = Promise.all(candidates(saved.map(row=>row.source)).slice(0,4).map(useSource));
    const discovered = await signed;
    if (found.size < plan.count && !lookupSignal.aborted) {
      await Promise.all(candidates(discovered).slice(0,8).map(useSource));
    }
    await savedChecks;
  })();
  let onAbort: () => void = () => {};
  try {
    await Promise.race([work, new Promise<void>(resolve=>{
      onAbort = () => resolve();
      if (lookupSignal.aborted) resolve();
      else lookupSignal.addEventListener("abort",onAbort,{once:true});
    })]);
  } finally { lookupSignal.removeEventListener("abort",onAbort); }
  signal.throwIfAborted();
  const results = [...found].slice(0,plan.count);
  return {success:results.length === plan.count,artifactUrl:undefined,summary:[
    "**" + results.length + "/" + plan.count + " additional businesses verified.**",
    ...results.map(([handle,{title,source}])=>"- **"+title+"** — `@"+handle+"`. [Official site]("+source.replaceAll("(", "%28").replaceAll(")", "%29")+")"),
    results.length < plan.count ? "I couldn't verify more matching official sites within this lookup." : ""
  ].filter(Boolean).join("\n")};
}

export async function executeFast(plan:Workflow,dir:string,signal:AbortSignal,search=publicSearchHits,workspace=WORKSPACE_ROOT,readSource=fetchUrlText) {
  signal.throwIfAborted();
  if (plan.kind === "reddit_campaign") return prepareRedditCampaign(plan.topic);
  if (plan.kind === "instagram_campaign") return prepareInstagramCampaign(dir,signal,plan.followRequested);
  if (plan.kind === "dispatch") return solveDispatch(plan);
  if (plan.kind === "conversion_comparison") return compareConversionRates(plan);
  if (plan.kind === "csv_audit") return auditCsv(plan,signal,workspace);
  if (plan.kind === "sf_junk_hauler_count") return countRegisteredJunkHaulers(signal);
  if(plan.kind==="calculate"){
    try{return {success:true,summary:runCalculation(plan.expression),artifactUrl:undefined};}
    catch{return {success:false,summary:"I couldn't evaluate that arithmetic expression. Check the numbers and operators.",artifactUrl:undefined};}
  }
  if (plan.officialDesign) return verifyMoreDesigners(plan,dir,signal,search,readSource);
  const found=new Map<string,Row>();
  const add=(row:Row)=>{
    const service=tradeOf(row.service);
    const area=bay.exec(row.area)?.[0];
    if(!area || !service || (plan.trade && service!==plan.trade))return;
    if(plan.area!=="bay area" && !new RegExp("\\b"+plan.area+"\\b","i").test(row.area))return;
    if(!plan.excludedHandles?.has(row.handle) && !found.has(row.handle))found.set(row.handle,{...row,service,area:plan.area==="bay area"?area:plan.area});
  }
  for(const row of await savedRows(dir,signal)) add(row);

  if(!plan.savedOnly && found.size<plan.count){
    const limit=envInteger("BROWSER_AGENT_RESEARCH_BATCH_ITEMS",8,1,30);
    const width=envInteger("BROWSER_AGENT_RESEARCH_CONCURRENCY",4,1,10);
    const queries=(plan.trade ? (plan.area==="bay area"?["bay area","san jose","san francisco","oakland","fremont","berkeley"]:[plan.area])
      .map(city=>plan.trade+" "+city) : Object.keys(trades).map(service=>service+" "+plan.area)).slice(0,limit);
    const queryLimit = plan.excludedHandles ? width * 2 : queries.length;
    for(let i=0;i<Math.min(queryLimit, queries.length) && found.size<plan.count;i+=width){
      signal.throwIfAborted();
      const batch=await Promise.allSettled(queries.slice(i,i+width).map(q=>search("site:instagram.com "+q,signal)));
      signal.throwIfAborted();
      for(const result of batch)if(result.status==="fulfilled")for(const hit of result.value){
        const handle=profile(hit.href);
        const evidence=hit.title+" "+hit.snippet;
        if(handle)add({handle,area:evidence,service:evidence,source:"https://www.instagram.com/"+handle+"/",origin:"search"});
      }
    }
  }
  signal.throwIfAborted();
  // Round-robin by trade so a general request covers more than the first category.
  const buckets=new Map<string,Row[]>();
  for(const row of found.values()){
    if(!buckets.has(row.service))buckets.set(row.service,[]);
    buckets.get(row.service)!.push(row);
  }
  const rows:Row[]=[];
  for(let round=0;rows.length<Math.min(plan.count,found.size);round++){
    for(const group of buckets.values()){
      if(group[round])rows.push(group[round]);
      if(rows.length===plan.count)break;
    }
  }
  let artifactUrl:string|undefined;
  if(plan.save && rows.length){
    const filename="instagram-leads-"+randomUUID()+".csv";
    const path=join(dir,filename);
    const csv=["instagram_handle,instagram_url,service,base_city_or_area,source_url,origin",
      ...rows.map(r=>[r.handle,"https://www.instagram.com/"+r.handle+"/",r.service,r.area,r.source,r.origin]
        .map(v=>'"'+v.replace(/"/g,'""')+'"').join(","))].join("\n")+"\n";
    validateCsvShape(csv,path);
    await mkdir(dir,{recursive:true});
    signal.throwIfAborted();
    await writeFile(path,csv,{flag:"wx",mode:0o600});
    const saved=await readFile(path,"utf8");
    if(saved!==csv || collectionReceipt(saved,path)?.count!==rows.length)throw Error("Could not verify saved candidates.");
    artifactUrl=artifactUrlFor(filename);
  }
  const summary=[rows.length+"/"+plan.count+" Instagram candidates ("+rows.filter(r=>r.origin==="saved").length+" from saved lists). Profiles have not been checked live.",
    ...rows.map(r=>"- [@"+r.handle+"](https://www.instagram.com/"+r.handle+"/) · "+r.service+" · "+r.area),
    artifactUrl?"[Download CSV]("+artifactUrl+")":"",
    rows.length<plan.count?"Insufficient matching sources. No additional handles were inferred.":""].filter(Boolean).join("\n");
  return {success:rows.length===plan.count,summary,artifactUrl};
}
