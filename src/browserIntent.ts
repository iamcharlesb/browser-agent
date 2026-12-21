/** User wording for the browser embedded in Pilo, including common shorthand. */
export const EXPLICIT_BROWSER_REQUEST = /\b(?:(?:use|open|check|inspect|read|look at|connect to|recognize|see)\s+(?:(?:the|my|your|pilo['’]?s?)\s+)?(?:(?:in[ -]?app|in[ -]?built|built[ -]?in|embedded|internal|in)\s*)?(?:browser|chrome)|(?:in|with|via)\s+(?:(?:the|my|your)\s+)?(?:(?:in[ -]?app|built[ -]?in|embedded|internal|in)\s*)?(?:browser|chrome))\b/i;

/** Explicit request for Pilo's built-in / embedded browser (never external Chrome). */
export const IN_APP_BROWSER_REQUEST = /\b(?:(?:in[ -]?app|in[ -]?built|built[ -]?in|embedded|internal|in)\s+browser|pilo['’]?s?\s+(?:(?:in[ -]?app|built[ -]?in|embedded|internal)\s+)?browser)\b/i;

export const BROWSER_OPT_OUT = /\b(?:(?:don[\x27’]t|do not|never)\s+browse|no\s+(?:(?:in[ -]?app|built[ -]?in|embedded|internal|in)\s*)?(?:browser|chrome)|(?:don['’]t|do not|never)\s+(?:open|use|launch|access|control)\s+(?:(?:the|my|your)\s+)?(?:(?:in[ -]?app|built[ -]?in|embedded|internal|in)\s*)?(?:browser|chrome))\b/i;

export const RECHECK_REQUEST = /^(?:please\s+)?(?:reaso?n again|think again|reconsider|double[- ]check)(?: please)?[.!? ]*$/i;
export const BROWSER_CONTINUATION = /^(?:yes(?: sir|,? (?:pls|please))?|yep|yeah|sure|please|ok(?:ay)?|continue|proceed|go ahead|do it|open it|check it|play it|take over|try again|retry|check again|check now|look now|inspect now|now|can you try again)[.!? ]*$/i;

export const VISIT_AND_FOLLOW_GROUP = /^(?:(?:good|okay|ok|great|thanks|please|now|can you)[, ]+)*(?:go to|open|visit) (?:their|the listed|those|these) instagram (?:handles?|profiles?|accounts?) (?:and|then) follow (?:all of )?them[.!? ]*$/i;

export function currentBrowserRequest(task: string): string {
  const marker = "User request:";
  const request = task.split("\n\nUSER ATTACHMENTS (", 1)[0];
  const index = request.indexOf(marker);
  return (index < 0 ? request : request.slice(index + marker.length)).trim();
}

const confirmation = /^(?:yes(?: sir)?|yep|yeah|sure|okay?|continue|proceed|go ahead|do it|check it|use the browser)[.! ]*$/i;
const outsidePilo = /^(?:(?:no|i mean|use|check|look|it[’']?s|the one)\s+)*(?:from\s+)?outside\s+(?:of\s+)?pilo[.!? ]*$/i;
const externalChrome = /\b(?:outside|external|regular|personal|my)\s+(?:google\s+)?chrome\b|\bchrome\s+outside (?:of )?pilo\b/i;

export function requestedBrowserTarget(
  task: string,
  history: readonly { role: string; text: string }[] = []
): { external: boolean; profile?: string } | undefined {
  const request = currentBrowserRequest(task);
  if (BROWSER_OPT_OUT.test(request)) return;
  const prior = history.filter(turn => turn.role === "user" && currentBrowserRequest(turn.text) !== request).slice(-2);
  const confirmed = confirmation.test(request) || BROWSER_CONTINUATION.test(request);
  if (confirmed) {
    const users = history.filter(turn => turn.role === "user");
    for (let i = users.length - 1; i >= 0; i--) {
      const text = currentBrowserRequest(users[i].text);
      if (text === request || BROWSER_CONTINUATION.test(text)) continue;
      return requestedBrowserTarget(text, users.slice(0, i));
    }
    return;
  }
  const current = request;
  if (/^(?:how|what|why|which|where)\b/i.test(current) && !/\bfor me\b/i.test(current)) return;
  const external = externalChrome.test(current) || outsidePilo.test(current);
  // Website profiles are not browser-cookie profiles. Bind unquoted names to an
  // adjacent browser instruction, rather than any "use X profile" elsewhere in prose.
  const namedProfile = (current.match(/\b(?:chrome|browser) profile\s+(?:named\s+)?["“]([^"”]+)["”]/i)
    ?? current.match(/\b(?:from|using|use)\s+(?:the\s+)?["“]([^"”]+)["”]\s+(?:chrome\s+|browser\s+)?profile\b/i))?.[1].trim();
  const unquotedProfile = (current.match(/\b(?:from|using|use)\s+(?:the\s+)?([\w-]+(?: [\w-]+){0,2})\s+(?:chrome|browser) profile\b/i)
    ?? current.match(/\b(?:chrome|browser)\s+from\s+(?:the\s+)?([\w-]+)\s+profile\b/i))?.[1].trim();
  const descriptiveProfile = /\b(?:actual|main|user|live|current|same|exact|each|next|own|readable|unknown|existing|corresponding|relevant|no|if)\b/i;
  const profile = namedProfile || (unquotedProfile && !descriptiveProfile.test(unquotedProfile) ? unquotedProfile : undefined);
  if (external) {
    // A correction can change the browser without repeating the requested profile.
    const previous = prior.at(-1);
    const correction = /\b(?:not|instead|outside)\b/i.test(current);
    const inherited = correction && previous
      ? requestedBrowserTarget(previous.text, history.slice(0, history.lastIndexOf(previous)))?.profile
      : undefined;
    return { external: true, profile: profile || inherited };
  }
  if (profile && /\b(?:browser|chrome)\b/i.test(current)) return { external: false, profile };
}

export function externalChromeEndpoint(profile: string | undefined, boundProfile = process.env.BROWSER_AGENT_EXTERNAL_CHROME_PROFILE,
  endpoint = process.env.BROWSER_AGENT_EXTERNAL_CHROME_ENDPOINT): string | undefined {
  if (!boundProfile?.trim() || (profile && profile.toLowerCase() !== boundProfile.trim().toLowerCase()) || !endpoint) return;
  // This binding is operator configuration, never taken from a chat message.
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}\/?$/i.test(endpoint)) return;
  try { return new URL(endpoint).origin; } catch { return; }
}

/** Questions about the visible browser are requests for observation. */
export const CURRENT_BROWSER_QUESTION = /\b(?:what|which)\b[^.!?\n]{0,50}\b(?:website|site|page|tab)\b[^.!?\n]{0,80}\b(?:open(?:ed)?|current(?:ly)?|browser|chrome)\b|\b(?:identify|read|inspect|look at|check)\b[^.!?\n]{0,40}\b(?:this|current|active|opened?)\s+(?:website|site|page|tab)\b/i;
