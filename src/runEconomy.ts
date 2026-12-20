import { envFlag, envInteger } from "./runtimeConfig";
import { currentBrowserRequest } from "./browserIntent";

type Schedule = {paused?:boolean; botName:string; task:string; status:string; nextRunAt:string; lastRunAt?:string; timeZone?:string; grant?:{outward?:boolean}};
type Turn = {role:string; text:string};

export function followScheduleReply(task:string, history:Turn[], schedules:Schedule[]) {
  const request = currentBrowserRequest(task);
  const timing = (text:string) => /^(?:at )?(?:what time|when)\b/i.test(text)
    && /\bfollow\b/i.test(text) && /\b(?:instagram|handles|hanldes|accounts|profiles)\b/i.test(text)
    && !/\b(?:and|then|change|cancel|reschedule|tomorrow|yesterday)\b/i.test(text);
  const prior = history.filter(t=>t.role==="user").map(t=>currentBrowserRequest(t.text)).filter(t=>t!==request).at(-1);
  const clarify = /^(?:please )?start (?:from )?today[.!? ]*$/i.test(request) && timing(prior || "");
  if (!timing(request) && !clarify) return;
  const rows = schedules.filter(s=>!s.paused && ["scheduled","queued","running"].includes(s.status)
    && /\bfollow\b/i.test(s.task) && /instagram/i.test(s.botName+" "+s.task));
  const lines = rows.map(s=>{
    const format = (date:string) => new Date(date).toLocaleString("en-US",{
      timeZone:s.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      month:"short", day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"
    });
    const timing = s.status==="scheduled" ? "next run "+format(s.nextRunAt) : s.status;
    return "- "+s.botName+" — "+timing+(s.lastRunAt ? ", last started "+format(s.lastRunAt) : "")
      + (s.grant?.outward ? "" : " (no approval for automatic follows)");
  });
  return [...(lines.length ? lines : ["No active Instagram follow schedule found."]),
    "Run times do not confirm successful follows.",
    clarify ? "Do you mean a one-time run now or a schedule change? No work started or schedule changed." : ""
  ].filter(Boolean).join("\n");
}

const resumeRequest = /^(?:please )?(?:resume(?: from verified progress)?|continue|retry|try again)[.!? ]*$/i;
const pausedReply = /^(?:Requires follow-up\.\s*)?(?:Paused before another model call to stay within the run budget|Stopped by circuit breaker:|Paused after \d+ model turns without a new verified checkpoint|The previous run reached its limit\.)/i;

export function pausedRunTask(task: string, history: Turn[]): string | undefined {
  const request = currentBrowserRequest(task);
  if (!resumeRequest.test(request)) return;
  let index = history.length - 1;
  if (history[index]?.role === "user" && currentBrowserRequest(history[index].text) === request) index--;
  const lastReply = history[index];
  if (lastReply?.role !== "agent" || !pausedReply.test(lastReply.text.trim())) return;
  for (; index >= 0; index--) {
    const turn = history[index];
    if (turn.role === "agent") {
      if (!pausedReply.test(turn.text.trim())) return;
    } else if (turn.role === "user" && !resumeRequest.test(currentBrowserRequest(turn.text))) {
      return turn.text;
    }
  }
}

export function pausedRunReply(task: string, history: Turn[]): string | undefined {
  if (!pausedRunTask(task, history)) return;
  return "The previous run reached its limit. I couldn't safely restart this task from the available progress. Name the saved item or specify the next action.";
}

export class RunLimit extends Error {}
export class CloudRunLimit extends RunLimit {}

function searchTopic(query: string): string {
  return [...new Set(query.toLowerCase()
    .replace(/\bsite:(?:www\.)?instagram\.com\b/g, "instagram")
    .replace(/\b(?:landscaping|landscape (?:architecture|design))\b/g, "landscape")
    .replace(/\b(?:companies|company|business(?:es)?|firms?|accounts?|handles?|profiles?|pages?|lists?|social|media|ca|california|instagram|20\d\d)\b/g, "")
    .match(/[\p{L}\p{N}]+/gu) || [])].sort().join(" ");
}

export class RunEconomy {
  private calls = 0;
  private tokens = 0;
  private lastSize = 0;
  private readonly reads = new Map<string,number>();
  private repeated = false;
  private readonly searchedTopics = new Map<string, number>();
  private readonly evidence = new Set<string>();
  private discoveryCount = 0;
  private rejectedSearches = 0;
  private emptyWebSearches = 0;
  private readonly seenCheckpoints = new Set<string>();
  private checkpointTurns = 0;

  admitSearch(queries: string[]): string | undefined {
    if (this.uninterrupted) return undefined;
    const pending = new Map(this.searchedTopics);
    let tooSimilar = false;
    for (const query of queries) {
      const topic = searchTopic(query);
      const count = (pending.get(topic) || 0) + 1;
      if (topic && count > 2) tooSimilar = true;
      pending.set(topic, count);
    }
    if (tooSimilar || this.discoveryCount + queries.length > 8) {
      this.rejectedSearches++;
      return "Search limit reached for this stage. Read a candidate source or open an exact profile from the results. If no candidate is available, report the blocker.";
    }
    for (const [topic, count] of pending) this.searchedTopics.set(topic, count);
    this.discoveryCount += queries.length;
  }
  constructor(private cloud:boolean,
    private readonly turnLimit=envInteger("BROWSER_AGENT_CLOUD_TURNS",16),
    private readonly tokenLimit=envInteger("BROWSER_AGENT_CLOUD_TOKENS",120000,1,100000000),
    private readonly checkpointTurnLimit=envInteger("BROWSER_AGENT_CHECKPOINT_TURNS",10,1,100),
    private readonly uninterrupted=envFlag("BROWSER_AGENT_UNINTERRUPTED")) {}

  useLocalModel() { this.cloud = false; }

  observe(event:Record<string,unknown>, progress:string) {
    if (event.type==="usage") {
      const size = Math.max(Number(event.totalTokens)||0,(Number(event.promptTokens)||0)+(Number(event.completionTokens)||0));
      this.tokens += size;
      if (size>0) this.lastSize=size;
    }
    if (event.type === "step" && event.ok === true &&
        ["fetch_url","navigate","extract_page_data","inspect_view","workspace_file","instagram_batch"].includes(String(event.toolName))) {
      const evidence = JSON.stringify([event.toolName,event.toolInput,event.url,event.evidenceKey || event.message]);
      if (!this.evidence.has(evidence)) {
        this.searchedTopics.clear();
        this.discoveryCount = 0;
        this.rejectedSearches = 0;
        this.evidence.add(evidence);
      }
    }
    if (event.type==="step") {
      const tool = String(event.toolName);
      // Opening or interacting with another page does not restore an empty search backend.
      if (tool === "web_search") {
        if (event.ok === true) this.emptyWebSearches = 0;
        else if (String(event.message).startsWith("No web search results found for ")) this.emptyWebSearches++;
      }
      if (["web_search","fetch_url","navigate","extract_page_data","inspect_view"].includes(tool)) {
        const key = JSON.stringify([progress,tool,event.toolInput,event.url,event.evidenceKey || event.message]);
        const count = (this.reads.get(key) || 0)+1;
        this.reads.set(key,count);
        this.repeated = count>=3;
      } else if (event.ok && !["update_plan","scroll_page","wait"].includes(tool)) {
        this.reads.clear();
        this.repeated=false;
      }
    }
    if (event.type!=="request_context") return;
    if (progress && !this.seenCheckpoints.has(progress)) {
      this.seenCheckpoints.add(progress);
      this.checkpointTurns = 0;
    }
    if (this.uninterrupted) {
      this.calls++;
      if (progress) this.checkpointTurns++;
      return;
    }
    if (progress && this.checkpointTurns >= this.checkpointTurnLimit) {
      throw new RunLimit("Paused after " + this.checkpointTurns + " model turns without a new verified checkpoint.");
    }
    if (this.emptyWebSearches >= 4) {
      throw new RunLimit("Web search returned no results four times. Use exact profile links or a saved candidate list to continue.");
    }
    if (this.rejectedSearches >= 2) throw new RunLimit("Stopped after repeated search rewrites without new evidence.");
    if (this.repeated) throw new RunLimit("Paused after the same lookup returned identical evidence three times. Try a different source or provide a verified list.");
    if (this.cloud && (this.calls>=this.turnLimit || this.tokens>=this.tokenLimit ||
        this.tokens+this.lastSize>this.tokenLimit)) {
      throw new CloudRunLimit("Paused before another model call to stay within the run budget ("+this.calls+" turns, "+this.tokens+" reported tokens).");
    }
    this.calls++;
    if (progress) this.checkpointTurns++;
  }
}
