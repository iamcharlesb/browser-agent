import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { googlePropertyGuide } from "./siteAdapters";
import {
  accessDeniedRecoveryHint,
  chromeCdpLaunchCommand,
  sitePrefersConnectedChrome
} from "./browserController";

describe("site adapters and trust helpers", () => {
  it("marks Reddit and Google as Connected-Chrome preferred", () => {
    assert.equal(sitePrefersConnectedChrome("https://www.reddit.com/r/programming"), true);
    assert.equal(sitePrefersConnectedChrome("https://accounts.google.com/"), true);
    assert.equal(sitePrefersConnectedChrome("https://example.com/"), false);
  });

  it("hints CDP switch when not already connected", () => {
    const hint = accessDeniedRecoveryHint("persistent", "https://www.reddit.com/");
    assert.match(hint, /Connected Chrome/);
    assert.match(hint, /reddit_search/);
  });

  it("hints Connected Chrome when the in-app browser is blocked", () => {
    const hint = accessDeniedRecoveryHint("embedded", "https://accounts.google.com/");
    assert.match(hint, /in-app browser/i);
    assert.match(hint, /Connect my Chrome/);
  });

  it("builds a chrome CDP launch command", () => {
    const launch = chromeCdpLaunchCommand("http://127.0.0.1:9222", "/tmp/buddy-bot-chrome-cdp");
    assert.equal(launch.port, 9222);
    assert.match(launch.command, /remote-debugging-port=9222/);
    assert.match(launch.command, /buddy-bot-chrome-cdp/);
  });

  it("returns google property deep links", () => {
    const guide = googlePropertyGuide("search_console");
    assert.match(guide, /Search Console/);
    assert.match(guide, /search\.google\.com\/search-console/);
    assert.match(guide, /Connect my Chrome/);
  });
});

it('Reddit research preserves exact author/date evidence and reports API failures as failures',async()=>{
  const {redditSearch}=await import('./siteAdapters');
  const previous=globalThis.fetch;
  try {
    globalThis.fetch=async()=>new Response(JSON.stringify({data:{children:[{data:{title:'Cleaning business website',subreddit:'smallbusiness',author:'Local-Trade',created_utc:1767225600,permalink:'/r/smallbusiness/comments/example/',selftext:'Need a simple enquiry site.',locked:true}}]}}),{status:200});
    const result=await redditSearch({query:'cleaning website'});
    assert.equal(result.ok,true);assert.match(result.message,/u\/Local-Trade/);
    assert.match(result.message,/2026-01-01T00:00:00.000Z/);assert.match(result.message,/locked: true/);
    assert.match(result.message,/https:\/\/www.reddit.com\/r\/smallbusiness\/comments\/example\//);
    globalThis.fetch=async()=>new Response('Forbidden',{status:403});
    const denied=await redditSearch({query:'cleaning website'});
    assert.equal(denied.ok,false);assert.match(denied.message,/does not establish whether the browser is blocked/);
  } finally {globalThis.fetch=previous;}
});
