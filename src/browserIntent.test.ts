import test from "node:test";
import assert from "node:assert/strict";
import { BROWSER_OPT_OUT, externalChromeEndpoint, IN_APP_BROWSER_REQUEST, requestedBrowserTarget } from "./browserIntent";

test("an external Chrome correction and a short reply retain the requested profile", () => {
  const first = { role: "user", text: "can you check in the browser from catherine profile" };
  const correction = { role: "user", text: "not from your inbrowser but from outside chrome" };
  assert.deepEqual(requestedBrowserTarget(first.text), { external: false, profile: "catherine" });
  const external = { external: true, profile: "catherine" };
  assert.deepEqual(requestedBrowserTarget(correction.text, [first]), external);
  const history = [first, correction, { role: "agent", text: "Reply use the browser" }];
  assert.deepEqual(requestedBrowserTarget("yep", history), external);
  assert.equal(requestedBrowserTarget("no browser", history), undefined);
  assert.equal(requestedBrowserTarget("summarize the results", history), undefined);
  assert.equal(requestedBrowserTarget("check my user profile"), undefined);
});

test("external targets resolve only to the operator's matching loopback connection", () => {
  assert.equal(externalChromeEndpoint("catherine", "Catherine", "http://127.0.0.1:9222"), "http://127.0.0.1:9222");
  assert.equal(externalChromeEndpoint("other", "Catherine", "http://127.0.0.1:9222"), undefined);
  assert.equal(externalChromeEndpoint("catherine", "Catherine", "http://external.example:9222"), undefined);
  assert.equal(externalChromeEndpoint("catherine", "Catherine", "http://localhost:99999"), undefined);
});

test("outside Pilo corrections preserve the last requested Chrome profile across retries", () => {
  const turns = [
    {role:"user",text:"check the browser from Catherine profile"},
    {role:"user",text:"check now"},
    {role:"agent",text:"Only the embedded Google tab is visible"}
  ];
  assert.deepEqual(requestedBrowserTarget("outside pilo", turns), {external:true,profile:"Catherine"});
  assert.deepEqual(requestedBrowserTarget("Continue acting as Pilo. User request: outside pilo", turns), {external:true,profile:"Catherine"});
  assert.deepEqual(requestedBrowserTarget("check now", [...turns,{role:"user",text:"outside pilo"}]), {external:true,profile:"Catherine"});
  assert.equal(requestedBrowserTarget("Write an article about working outside Pilo"), undefined);
  assert.equal(requestedBrowserTarget("Do not use Chrome outside Pilo"), undefined);
});

test("in-app browser requests route to embedded mode and typos do not opt out of on-demand browser tools", () => {
  for (const phrase of [
    "use the in browser",
    "use the in-app browser",
    "open Instagram in the built-in browser",
    "check Pilo's embedded browser"
  ]) {
    assert.equal(IN_APP_BROWSER_REQUEST.test(phrase), true, phrase);
  }
  assert.equal(IN_APP_BROWSER_REQUEST.test("open external Chrome"), false);
  assert.equal(IN_APP_BROWSER_REQUEST.test("write a blog post"), false);
  assert.equal(BROWSER_OPT_OUT.test("can you engate with 3 handles now"), false);
  assert.equal(BROWSER_OPT_OUT.test("Do not use the browser for this"), true);
});

test('a detailed batch continuation retains established browser scope without enabling unrelated text work',async()=>{
  const {browserWorkRequested}=await import('./promptLoop');
  const task='Resume the existing batch until 10 eligible follows are confirmed today. Reuse the log and inspect later rows.';
  assert.equal(browserWorkRequested(task,'about:blank','act',true),true);
  assert.equal(browserWorkRequested(task,'about:blank','act'),false);
  assert.equal(browserWorkRequested(task,'about:blank','chat',true),false);
  assert.equal(browserWorkRequested('Continue writing the remaining account documentation.','about:blank','act',false),false);
  assert.equal(browserWorkRequested(task+' Do not use the browser.','about:blank','act',true),false);
});

test('a quantitative follow continuation attaches the browser instead of running discovery first',async()=>{
  const {requiresInitialBrowserState}=await import('./promptLoop');
  const {taskPrefersWebSearchFirst}=await import('./searchRouting');
  const request='Resume the existing Instagram batch until 10 eligible follows are confirmed today. Use @magicsite.ai in the existing Pilo browser. Read the source CSV and save outcomes.';
  assert.equal(requiresInitialBrowserState(request,'about:blank','act'),true);
  assert.equal(taskPrefersWebSearchFirst(request),false);
  assert.equal(requiresInitialBrowserState(request,'about:blank','chat'),false);
  assert.equal(requiresInitialBrowserState(request+' Do not use the browser.','about:blank','act'),false);
});

test('social-profile audit prose does not invent browser-cookie profile names',()=>{
  for(const text of ['Use Unknown if no readable profile is available. Open Instagram in the existing browser.', 'Use the browser to read the exact username from the actual profile URL.', 'Use the browser and verify each main profile header.', 'Audit the live browser. Use the target profile evidence.', 'Use the customer profile to check the account in the browser.', 'Use the destination profile and inspect it in the browser.']) {
    assert.equal(requestedBrowserTarget(text),undefined,text);
  }
  assert.deepEqual(requestedBrowserTarget('Use the Default browser profile'),{external:false,profile:'Default'});
  assert.deepEqual(requestedBrowserTarget('Use the "Catherine Work" browser profile'),{external:false,profile:'Catherine Work'});
});

test('an explicit browser instruction survives a detailed unfinished research continuation',async()=>{
  const {browserWorkRequested}=await import('./promptLoop');
  assert.equal(browserWorkRequested('Continue your unfinished Reddit research. Find 15 accounts. Use the browser and inspect the exact canonical profile URLs.','about:blank','browse'),true);
  assert.equal(browserWorkRequested('Continue the unfinished account documentation.','about:blank','browse'),false);
});
