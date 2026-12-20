/** Prefer API web_search over driving a browser search engine. */
import {requestedFollowTarget} from './researchProgress';

/** A measured SERP position needs the live ordered results, rather than search summaries. */
export function taskRequiresLiveSearchResults(task: string): boolean {
  const request=(task.replace(/^[\s\S]*User request:\s*/i, "").trim()||task.trim()).slice(0,2000);
  if(/^(?:how (?:do|can|to)|explain|what is|why)\b/i.test(request)&&!(/\bfor me\b/i.test(request)))return false;
  return /\b(?:check|find|measure|determine|verify|see|show|tell me|what|where|track)\b/i.test(request)
    && /\b(?:google|bing|search results?|serps?|keywords?)\b/i.test(request)
    && /\b(?:rank(?:s|ing)?|positions?|which page|page number)\b/i.test(request);
}

export function isBareSearchQuery(target: string): boolean {
  const value = target.trim();
  if (!value || value === "about:blank" || /:\/\//.test(value)) return false;
  // Domain-like host without spaces (example.com or example.com/path).
  if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(value) && !/\s/.test(value)) return false;
  return true;
}

function searchEngineKind(hostname: string): "google" | "bing" | "duckduckgo" | "yahoo" | null {
  const host = hostname.replace(/^www\./i, "").toLowerCase();
  if (/^(?:google\.[a-z.]+)$/i.test(host)) return "google";
  if (host === "bing.com") return "bing";
  if (host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) return "duckduckgo";
  if (host === "search.yahoo.com") return "yahoo";
  return null;
}

/** Search-engine home or search UI — not a retailer/product page. */
export function isSearchEngineSiteUrl(target: string): boolean {
  const raw = target.trim();
  if (!raw) return false;
  try {
    const url = new URL(/:\/\//.test(raw) ? raw : `https://${raw}`);
    const kind = searchEngineKind(url.hostname);
    if (!kind) return false;
    if (isSearchEngineResultsUrl(raw)) return true;
    const path = url.pathname.replace(/\/$/, "") || "/";
    if (kind === "google" && (path === "/" || path === "/webhp")) return true;
    if (kind === "bing" && path === "/") return true;
    if (kind === "duckduckgo" && (path === "/" || path === "")) return true;
    if (kind === "yahoo" && path === "/") return true;
    return false;
  } catch {
    return false;
  }
}

export function isLikelyProductPageUrl(target: string): boolean {
  const raw = target.trim();
  if (!raw) return false;
  try {
    const url = new URL(/:\/\//.test(raw) ? raw : `https://${raw}`);
    if (searchEngineKind(url.hostname)) return false;
    return /\/(?:products?|product-page|item|p\/|shop\/[^/]+|collections\/[^/]+\/products?)\b/i.test(url.pathname);
  } catch {
    return false;
  }
}

/** Public product/research asks should shortlist with web_search before Chrome. */
export function taskPrefersWebSearchFirst(task: string): boolean {
  if(taskRequiresLiveSearchResults(task)||requestedFollowTarget(task))return false;
  const request = (task.replace(/^[\s\S]*User request:\s*/i, "").trim() || task.trim()).slice(0, 1200);
  if (!request) return false;
  // A comparison of two supplied conversion samples needs arithmetic, not discovery.
  const samples = request.match(/\b\d[\d,]* (?:bookings?|conversions?) (?:from|out of) \d[\d,]* (?:visits?|sessions?)\b/gi);
  if ((samples?.length || 0) >= 2 && /\b(?:calculate|compare)\b/i.test(request) &&
      !/\b(?:benchmark against|search (?:the )?web|research|look up|industry (?:average|benchmark))\b/i.test(request)) return false;
  if (/\b(?:search console|gsc|ga4|google analytics|tag manager|ads manager|sign in|log in|my account|signed in|dashboard)\b/i.test(request)) {
    return false;
  }
  if (/\b(?:this page|current page|on screen|the open tab|click |upload |save |publish |editor|form module)\b/i.test(request)) {
    return false;
  }
  const urlInTask = /(https?:\/\/[^\s)]+)/i.exec(request)?.[1];
  if (urlInTask && !isSearchEngineSiteUrl(urlInTask) && !isSearchEngineResultsUrl(urlInTask) && !isBareSearchQuery(urlInTask)) {
    return false;
  }
  return /\b(?:find|search|look up|ship(?:ped|ping)?|shrub|tree|flower|plant|hibiscus|nursery|buy|price|compare|research)\b/i.test(request);
}

export function shouldBlockBrowserNavigation(task: string, navigateUrl: string): string | null {
  const url = navigateUrl.trim();
  if (!url) return null;
  if(!isBareSearchQuery(url)&&taskRequiresLiveSearchResults(task)&&(isSearchEngineResultsUrl(url)||isSearchEngineSiteUrl(url)))return null;
  if (isBareSearchQuery(url) || isSearchEngineResultsUrl(url) || isSearchEngineSiteUrl(url)) {
    return browserSearchBlockedMessage(searchQueryFromNavigateTarget(url) || url);
  }
  // Search-first is a discovery preference, not a permission boundary. Concrete
  // source/account/dashboard URLs remain available for authorized live inspection.
  return null;
}

export function isSearchEngineResultsUrl(target: string): boolean {
  const raw = target.trim();
  if (!raw) return false;
  try {
    const url = new URL(/:\/\//.test(raw) ? raw : `https://${raw}`);
    const kind = searchEngineKind(url.hostname);
    if (!kind) return false;
    if (kind === "google") {
      return url.pathname === "/search" || url.pathname.startsWith("/search") || url.pathname === "/url";
    }
    if (kind === "bing" || kind === "yahoo") {
      return url.pathname.startsWith("/search");
    }
    // DuckDuckGo HTML/lite/search pages with a query.
    return url.searchParams.has("q") || /\/html\/?$/i.test(url.pathname);
  } catch {
    return false;
  }
}

export function browserSearchBlockedMessage(queryHint?: string): string {
  const q = (queryHint || "").trim().slice(0, 160);
  return (
    "Use web_search for public research and shopping discovery instead of opening or typing into Google/Bing/DuckDuckGo in the browser. " +
    (q ? `Call web_search({ query: ${JSON.stringify(q)} }). ` : "Call web_search with the user's lookup. ") +
    "After shortlisting, use fetch_url on a specific retailer or product URL when you need to verify price, size, stock, or shipping."
  );
}

/** Extract a usable query from a search-engine URL or bare query string. */
export function searchQueryFromNavigateTarget(target: string): string {
  const raw = target.trim();
  if (isBareSearchQuery(raw)) return raw.slice(0, 200);
  try {
    const url = new URL(/:\/\//.test(raw) ? raw : `https://${raw}`);
    const q = url.searchParams.get("q") || url.searchParams.get("p");
    if (q) return q.slice(0, 200);
  } catch {
    // ignore
  }
  return "";
}
