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
