import { randomUUID } from "node:crypto";
import { open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { EXPLICIT_BROWSER_REQUEST } from "./browserIntent";

export const INSTAGRAM_ORIGIN = "https://www.instagram.com";
export type InstagramKind = "follow" | "like" | "comment";
type InstagramStatus = "pending" | "approved" | "denied" | "running" | "verified" | "already_present" | "uncertain";

export interface InstagramProposal {
  id: string;
  profile: string;
  kind: InstagramKind;
  target: string;
  reason: string;
  comment?: string;
  revision: number;
  status: InstagramStatus;
  startedAt?: number;
  detail?: string;
}

export type InstagramOutcome = {
  status: "verified" | "already_present" | "uncertain";
  detail: string;
};

const DAY = 24 * 60 * 60 * 1000;
const RESERVED = /^(accounts|about|api|business|challenge|developer|direct|directory|emails|explore|help|instagram|legal|oauth|p|privacy|reel|reels|share|stories|tags|terms|tv|web)$/i;

export function instagramTarget(value: unknown, kind: InstagramKind, origin = INSTAGRAM_ORIGIN): string {
  if (typeof value !== "string") throw new Error("Supply an exact Instagram URL.");
  const url = new URL(value);
  const sameSite = url.origin === origin || (origin === INSTAGRAM_ORIGIN && url.origin === "https://instagram.com");
  const profile = /^\/([a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?)\/?$/i.exec(url.pathname)?.[1];
  const post = /^\/(p|reel)\/([a-zA-Z0-9_-]{1,80})\/?$/.exec(url.pathname);
  if (!sameSite || url.username || url.password) throw new Error("Use an Instagram profile or post URL.");
  if (kind === "follow" && profile && !RESERVED.test(profile) && !profile.includes("..")) {
    return origin + "/" + profile.toLowerCase() + "/";
  }
  if (kind !== "follow" && post) return origin + "/" + post[1] + "/" + post[2] + "/";
  throw new Error(kind === "follow" ? "Follow proposals require a profile URL." : "Like and comment proposals require an exact post or reel URL.");
}

function commentText(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || value.length > 2200 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error("Enter a single-line comment of up to 2,200 characters without surrounding whitespace.");
  }
  return value;
}

/** Public business discovery can run before any signed-in Instagram work. */
export function publicInstagramResearchQuery(request: string): string | undefined {
  if (EXPLICIT_BROWSER_REQUEST.test(request) ||
      /\b(?:sign[ -]?in|log[ -]?in|open instagram|use instagram(?:['’]s)? search|(?:do not|don't|never) (?:use|search) the web)\b/i.test(request)) return;
  if (!/^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:find|list|identify|research|get|look up)\b/i.test(request) ||
      !/\binstagram\b/i.test(request) ||
      !/\b(?:compan(?:y|ies)|business(?:es)?|contractors?|providers?|studios?|firms?)\b/i.test(request)) return;
  const discovery = request.split(/\s+that (?:have|has|publish)\b|,\s*(?:list each|include|and follow)\b|\s+(?:and|then) follow\b|[.!?](?:\s|$)/i,1)[0]
    .replace(/^(?:please\s+)?(?:(?:can|could|would) you\s+)?(?:find|list|identify|research|get|look up)\s+(?:\d+\s+)?/i,"").trim();
  if (discovery) return discovery.slice(0,170) + (/\binstagram\b/i.test(discovery) ? "" : " official website Instagram");
}

export function instagramResearchScope(input: { task: string; botName?: string; profileId?: string; skillId?: string; scheduleId?: string }, history: string, scheduledBatch: boolean): boolean {
  const instagram = /\b(?:instagram|ig followers)\b/i;
  const growth = /\b(?:growth|grow|engage\w*|followers|research|propos\w*|queue|draft|shortlist|campaign)\b/i;
  const continuation = /^(?:please\s+)?(?:approve|run|resume|continue|follow|like|comment|yes|go ahead)\b/i;
  return scheduledBatch || Boolean(publicInstagramResearchQuery(input.task)) || input.profileId === "instagram" || input.skillId === "Instagram_Follower_Growth" ||
    /^instagram follower growth$/i.test(input.botName || "") ||
    (instagram.test(input.task) && (Boolean(input.scheduleId) || growth.test(input.task) ||
      (input.profileId === "marketing" && /\b(?:follow|like|comment)\b/i.test(input.task)))) ||
    (continuation.test(input.task) && instagram.test(history) && growth.test(history));
}

/** Single local operator. Persist the attempt before opening the browser so crashes fail closed. */
export class InstagramQueue {
  private writes: Promise<unknown> = Promise.resolve();
  private executing = new Set<string>();

  constructor(private file: string, readonly origin: string, private dailyLimit: number, private paceMs: number) {}

  private async read(): Promise<InstagramProposal[]> {
    try {
      const rows: unknown = JSON.parse(await readFile(this.file, "utf8"));
      if (!Array.isArray(rows)) throw new Error("Instagram queue could not be read.");
      return rows;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  private async save(rows: InstagramProposal[]): Promise<void> {
    const temp = this.file + "." + randomUUID();
    const handle = await open(temp, "wx", 0o600);
    try {
      try {
        await handle.writeFile(JSON.stringify(rows));
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temp, this.file);
      if (process.platform !== "win32") {
        const directory = await open(dirname(this.file), "r");
        try { await directory.sync(); } finally { await directory.close(); }
      }
    } finally { await rm(temp, { force: true }); }
  }

  private update<T>(apply: (rows: InstagramProposal[]) => T): Promise<T> {
    const work = this.writes.then(async () => {
      const rows = await this.read();
      const result = apply(rows);
      await this.save(rows);
      return result;
    });
    this.writes = work.catch(() => undefined);
    return work;
  }

  async list(profile: string): Promise<InstagramProposal[]> {
    return (await this.read()).filter(item => item.profile === profile).reverse().map(item =>
      item.status === "running" && !this.executing.has(item.id)
        ? { ...item, status: "uncertain", detail: "Pilo stopped during this attempt. Check Instagram before taking any further action." }
        : item);
  }

  propose(profile: string, input: Record<string, unknown>): Promise<InstagramProposal> {
    const kind = input.kind;
    if (kind !== "follow" && kind !== "like" && kind !== "comment") throw new Error("Choose follow, like, or comment.");
    const target = instagramTarget(input.target, kind, this.origin);
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (!reason || reason.length > 500) throw new Error("Explain the target's relevance in up to 500 characters.");
    const comment = kind === "comment" ? commentText(input.comment) : undefined;
    return this.update(rows => {
      // Reel and post URLs may address the same media shortcode.
      const key = (url: string) => kind === "follow" ? url : new URL(url).pathname.split("/")[2];
      const existing = rows.find(item => item.profile === profile && item.kind === kind && key(item.target) === key(target));
      if (existing) return existing;
      const item: InstagramProposal = { id: randomUUID(), profile, kind, target, reason, comment, revision: 1, status: "pending" };
      rows.push(item);
      return item;
    });
  }

  private find(rows: InstagramProposal[], profile: string, id: string, revision: unknown): InstagramProposal {
    const item = rows.find(row => row.id === id && row.profile === profile);
    if (!item || item.revision !== revision) throw new Error("The proposal changed or is unavailable. Reload the queue before continuing.");
    return item;
  }

  review(profile: string, id: string, input: Record<string, unknown>): Promise<InstagramProposal> {
    return this.update(rows => {
      const item = this.find(rows, profile, id, input.revision);
      if (item.status !== "pending" && item.status !== "approved") throw new Error("This proposal is closed to review.");
      switch (input.action) {
        case "edit":
          if (item.kind !== "comment") throw new Error("Only comment drafts can be edited.");
          item.comment = commentText(input.comment);
          item.status = "pending";
          break;
        case "approve":
          item.status = "approved";
          break;
        case "deny":
          item.status = "denied";
          break;
        default: throw new Error("Choose edit, approve, or deny.");
      }
      item.revision++;
      return item;
    });
  }

  async run(profile: string, id: string, revision: unknown, execute: (item: InstagramProposal) => Promise<InstagramOutcome>): Promise<InstagramProposal> {
    const item = await this.update(rows => {
      const item = this.find(rows, profile, id, revision);
      if (item.status !== "approved") throw new Error("Only a reviewed, approved proposal can run, once.");
      const now = Date.now();
      const attempts = rows.flatMap(row => row.startedAt === undefined ? [] : [row.startedAt]);
      if (attempts.filter(time => now - time < DAY).length >= this.dailyLimit) throw new Error("Instagram’s rolling 24-hour attempt limit has been reached.");
      if (attempts.some(time => now - time < this.paceMs)) throw new Error("Wait for the Instagram pacing interval before running another proposal.");
      item.status = "running";
      item.startedAt = now;
      item.revision++;
      return item;
    });
    this.executing.add(item.id);
    try {
      let result: InstagramOutcome;
      try { result = await execute(item); }
      catch { result = { status: "uncertain", detail: "The outcome could not be verified. Check Instagram before taking any further action." }; }
      return await this.update(rows => {
        const current = this.find(rows, profile, id, item.revision);
        Object.assign(current, result, { revision: current.revision + 1 });
        return current;
      });
    } finally { this.executing.delete(item.id); }
  }
}
