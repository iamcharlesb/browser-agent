import assert from "node:assert/strict";
import { test } from "node:test";
import dns = require("node:dns/promises");
import https = require("node:https");
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { fetchUrlText, hostedSearchConfig, hostedWebSearch, htmlToText, pageImageCandidates, pageLinkCandidates, researchBatch, pageReadRecovery, serperSearchConfig, serperWebSearch } from "./webResearch";

test("footer profile links survive text stripping without invented or executable destinations", () => {
  const html=`<nav><a href="/about">About</a></nav><footer><a href="https://www.instagram.com/example_plumber/?hl=en" aria-label="Instagram"><svg></svg></a>
    <a href="/contact?x=1&amp;y=2">Contact &amp; hours</a><a href="javascript:alert(1)">bad</a>
    <a href="https://user:pass@example.test/private">private</a></footer><script>const a='<a href="https://fake.test/">fake</a>';</script>`;
  assert.doesNotMatch(htmlToText(html).text,/example_plumber/);
  assert.deepEqual(pageLinkCandidates(html,"https://business.test/"),[
    {label:"Instagram",url:"https://www.instagram.com/example_plumber/?hl=en"},
    {label:"About",url:"https://business.test/about"},{label:"Contact & hours",url:"https://business.test/contact?x=1&y=2"}
  ]);
});

test("research batches preserve ordered successes and failures and honor cancellation",async()=>{
  assert.match(await researchBatch(['one','two','one'],async item=>{if(item==='two')throw Error('HTTP 403');return 'Source: https://business.test/';}),/Item 1: one[\s\S]*Source:[\s\S]*Item 2: two\nFAILED: HTTP 403/);
  await assert.rejects(researchBatch([],async()=>''),/Provide between/);
  const large=await researchBatch(['large','small'],async item=>item==='large'?'x'.repeat(50000):'Source: https://small.test/');
  assert.ok(large.length<24000);assert.match(large,/Item 2: small\nSource: https:\/\/small.test\//);
  const full=await researchBatch(Array.from({length:8},(_,i)=>String(i)+'x'.repeat(2000)),async()=> 'y'.repeat(50000));
  assert.ok(full.length<=24000);assert.match(full,/Item 8:/);
  const abort=new AbortController();abort.abort();
  await assert.rejects(researchBatch(['one'],async()=>'',abort.signal),/abort/i);
});

test("photo pages retain actual image URLs, including lazy images and social previews", () => {
  const html = `<meta property="og:image" content="https://cdn.example.test/hero.jpg?w=1600&amp;fit=crop">
    <img src="data:image/gif;base64,placeholder" data-src="/photos/garden.jpg">
    <img src="/photos/garden.jpg"><img src="javascript:alert(1)">
    <img src="https://user:password@example.test/private.jpg">
    <script>const fake = '<img src="/invented.jpg">';</script>
    <!-- <img src="/comment.jpg"> -->`;
  assert.deepEqual(pageImageCandidates(html, "https://stock.example.test/photo/garden"), [
    "https://cdn.example.test/hero.jpg?w=1600&fit=crop", "https://stock.example.test/photos/garden.jpg"
  ]);
  assert.equal(pageImageCandidates(Array.from({ length: 20 }, (_, i) => `<img src="/${i}.jpg">`).join(""), "https://example.test/").length, 12);
});

test("page text drops scripts, styles and navigation and keeps readable lines", () => {
  const { title, text } = htmlToText("<html><head><title>Hibiscus &amp; Co</title><style>p{}</style></head><body><nav>Menu</nav><p>Price: $49</p><script>track()</script><p>Ships to 95119</p></body></html>");
  assert.equal(title, "Hibiscus & Co");
  assert.match(text, /Price: \$49\nShips to 95119/);
  assert.doesNotMatch(text, /Menu|track/);
});

test("page reader refuses local and private network addresses", async () => {
  for (const url of ["http://localhost:8766/api/settings", "http://127.0.0.1/", "http://10.0.0.5/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/", "http://[64:ff9b::7f00:1]/", "http://[fe80::1]/", "http://169.254.169.254/latest", "file:///etc/passwd"]) {
    await assert.rejects(fetchUrlText(url), /local|private|http\(s\)/, url);
  }
});

test("page reader recovers from a missing www record and cites the actual page", async t => {
  const lookups: string[] = [];
  t.mock.method(dns, "lookup", async (hostname: string) => {
    lookups.push(hostname);
    if (hostname === "www.business.test") {
      throw Object.assign(new Error("getaddrinfo ENOTFOUND " + hostname), { code: "ENOTFOUND", hostname });
    }
    return [{ address: "93.184.216.34", family: 4 }];
  });
  const requests: string[] = [];
  t.mock.method(https, "request", (url: URL, _options: unknown, onResponse: (response: Readable) => void) => {
    const request = new EventEmitter();
    return Object.assign(request, { end() {
      requests.push(url.href);
      onResponse(Object.assign(Readable.from([Buffer.from("<p>Published business page</p>")]), {
        statusCode: 200, headers: {"content-type":"text/html"}
      }));
    } });
  });
  const result = await fetchUrlText("https://www.business.test/about");
  assert.deepEqual(lookups, ["www.business.test", "business.test"]);
  assert.deepEqual(requests, ["https://business.test/about"]);
  assert.match(result, /URL: https:\/\/business\.test\/about\nRecovered using the hostname without www/);
  assert.match(result, /Published business page/);

  await assert.rejects(fetchUrlText("https://www.business.test/about?ref=123"), /did not resolve/);
  assert.equal(requests.length, 1);
});

test("hosted search is skipped when the scrape backend is configured", () => {
  const previous = process.env.BROWSER_AGENT_SEARCH_BACKEND;
  process.env.BROWSER_AGENT_SEARCH_BACKEND = "scrape";
  try {
    assert.equal(hostedSearchConfig(), null);
    assert.equal(serperSearchConfig(), null);
  } finally {
    if (previous === undefined) delete process.env.BROWSER_AGENT_SEARCH_BACKEND;
    else process.env.BROWSER_AGENT_SEARCH_BACKEND = previous;
  }
});

test("hosted web search bounds slow providers without cancelling the caller", async (t) => {
  const previousTimeout = process.env.BROWSER_AGENT_HOSTED_SEARCH_TIMEOUT_MS;
  process.env.BROWSER_AGENT_HOSTED_SEARCH_TIMEOUT_MS = "100";
  const caller = new AbortController();
  t.mock.method(globalThis, "fetch", async (_input: string, init: RequestInit) => {
    await new Promise((_, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
      // The timeout signal does not keep the test process alive on its own.
      const keepAlive = setTimeout(() => reject(new Error("Hosted search deadline was not applied")), 1000);
      init.signal!.addEventListener("abort", () => clearTimeout(keepAlive), { once: true });
    });
  });
  try {
    await assert.rejects(hostedWebSearch("unique slow hosted search fixture", {apiKey:"fixture",model:"fixture"}, caller.signal), {name:"TimeoutError"});
    assert.equal(caller.signal.aborted, false);
  } finally {
    if (previousTimeout === undefined) delete process.env.BROWSER_AGENT_HOSTED_SEARCH_TIMEOUT_MS;
    else process.env.BROWSER_AGENT_HOSTED_SEARCH_TIMEOUT_MS = previousTimeout;
  }
});

test("serperWebSearch sends X-API-KEY, formats organic and answerBox results, and caches repeats", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let sentKey = "";
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    calls++;
    sentKey = String((init?.headers as Record<string, string>)?.["X-API-KEY"] || "");
    return Response.json({
      answerBox: { title: "Bay Maples", answer: "San Jose native garden studio", link: "https://baymaples.com/" },
      organic: [
        { title: "Bay Maples", link: "https://baymaples.com/", snippet: "Sustainable Bay Area landscape design." },
        { title: "KL Designs", link: "https://kldesigns.biz/", snippet: "Water-wise gardens in San Jose." }
      ]
    });
  }) as typeof fetch;
  try {
    const cfg = { apiKey: "test-serper-key", baseURL: "https://google.serper.dev/search", num: 10 };
    const first = await serperWebSearch("San Jose landscape design serper-test", cfg);
    const second = await serperWebSearch("San Jose landscape design serper-test", cfg);
    assert.equal(calls, 1);
    assert.equal(sentKey, "test-serper-key");
    assert.equal(first, second);
    assert.match(first, /Bay Maples.*https:\/\/baymaples\.com\//);
    assert.match(first, /KL Designs.*https:\/\/kldesigns\.biz\//);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('sparse redirected page reads expose a bounded generic recovery route without claiming it as evidence',()=>{
 const result=pageReadRecovery('Log in Community Rules','https://public.test/docs/policy/rules/?view=current#section','https://public.test/mod/policy/rules/');
 assert.match(result,/Extraction quality: sparse/);assert.match(result,/redirected to https:\/\/public.test\/mod\/policy\/rules\//);
 assert.match(result,/Possible parent page to inspect: https:\/\/public.test\/docs\/policy\//);
 assert.match(result,/not fetched or verified/);assert.doesNotMatch(result,/view=current|#section/);
 assert.equal(pageReadRecovery('Useful source text '.repeat(40),'https://public.test/docs/','https://public.test/docs/'),'');
 assert.doesNotMatch(pageReadRecovery('Brief','https://user:secret@public.test/private/','https://public.test/'),/Possible parent/);
});
