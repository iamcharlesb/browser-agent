import assert from "node:assert/strict";
import { test } from "node:test";
import {
  browserSearchBlockedMessage,
  isBareSearchQuery,
  isLikelyProductPageUrl,
  isSearchEngineResultsUrl,
  isSearchEngineSiteUrl,
  shouldBlockBrowserNavigation,
  taskPrefersWebSearchFirst,
  searchQueryFromNavigateTarget
  ,taskRequiresLiveSearchResults
} from "./searchRouting";

test("bare shopping queries are not treated as page URLs", () => {
  assert.equal(isBareSearchQuery("hibiscus 4ft shipped to 95119"), true);
  assert.equal(isBareSearchQuery("Trees.com 4-5 ft Pink Dogwood shipping California 95119"), true);
  assert.equal(isBareSearchQuery("https://trees.com/products/pink-dogwood"), false);
  assert.equal(isBareSearchQuery("trees.com/products/pink-dogwood"), false);
  assert.equal(isBareSearchQuery("about:blank"), false);
});

test("live keyword ranking permits result pagination while ordinary discovery stays browserless",()=>{
  const task='Check the Google organic rank of magicsite.ai for keyword electrical ai web builder';
  assert.equal(taskRequiresLiveSearchResults(task),true);
  assert.equal(taskPrefersWebSearchFirst(task),false);
  assert.equal(shouldBlockBrowserNavigation(task,'https://www.google.com/search?q=electrical+ai+web+builder&start=20'),null);
  for(const text of ['How do I improve my keyword ranking?','Explain Google ranking','Find a highly ranked plumber in San Jose','Research website builders'])assert.equal(taskRequiresLiveSearchResults(text),false,text);
  assert.match(shouldBlockBrowserNavigation('Find a highly ranked plumber','https://www.google.com/search?q=plumber')||'',/web_search/);
});

test("ranking capability is runtime scope rather than a model-supplied bypass flag",async()=>{
  const {executeTool}=await import('./agentTools');
  const {AgentOrchestrator,browserWorkRequested}=await import('./promptLoop');
  const url='https://www.google.com/search?q=electrical+ai+web+builder';let navigated='';
  const browser:any={isStarted:true,currentUrl:()=>navigated||'about:blank',navigate:async(value:string)=>{navigated=value;}};
  assert.equal((await executeTool('navigate',{url,allowSearchResults:true},browser)).ok,false);
  const task='Check Google keyword ranking for magicsite.ai';
  assert.equal(browserWorkRequested(task),true);
  assert.equal(browserWorkRequested('Do not use the browser; '+task),false);
  assert.equal(browserWorkRequested(task,'about:blank','chat'),false);
  const agent:any=new AgentOrchestrator({task,model:'local-engine',browser});
  assert.equal((await agent.executeBrowserAwareTool('navigate',{url})).ok,true);
  assert.equal(navigated,url);
});

test("search-engine result URLs are detected", () => {
  assert.equal(isSearchEngineResultsUrl("https://www.google.com/search?q=hibiscus+95119"), true);
  assert.equal(isSearchEngineResultsUrl("https://www.bing.com/search?q=dogwood"), true);
  assert.equal(isSearchEngineResultsUrl("https://html.duckduckgo.com/html/?q=plants"), true);
  assert.equal(isSearchEngineResultsUrl("https://trees.com/products/pink-dogwood"), false);
  assert.equal(isSearchEngineResultsUrl("https://search.google.com/search-console"), false);
});

test("blocked-search guidance points at web_search with the query", () => {
  assert.match(browserSearchBlockedMessage("flower shrubs 4 to 5ft 95119"), /web_search/);
  assert.match(browserSearchBlockedMessage("flower shrubs 4 to 5ft 95119"), /95119/);
  assert.equal(searchQueryFromNavigateTarget("https://www.google.com/search?q=pink+dogwood+95119"), "pink dogwood 95119");
  assert.equal(searchQueryFromNavigateTarget("4-5 ft flowering shrubs ship to 95119"), "4-5 ft flowering shrubs ship to 95119");
});

test("search engine discovery is blocked while concrete source URLs remain available", () => {
  const task = "Continue the conversation. User request: find flower shrubs 4 to 5ft shipped to 95119";
  assert.equal(isSearchEngineSiteUrl("https://www.google.com/"), true);
  assert.equal(isSearchEngineResultsUrl("https://www.google.com/search?q=shrubs"), true);
  assert.equal(taskPrefersWebSearchFirst(task), true);
  assert.equal(isLikelyProductPageUrl("https://plantologyusa.com/products/hibiscus-standard-1"), true);
  assert.match(shouldBlockBrowserNavigation(task, "https://www.google.com/search?q=shrubs") || "", /web_search/);
  assert.equal(shouldBlockBrowserNavigation(task, "https://www.trees.com/"), null);
  assert.equal(shouldBlockBrowserNavigation(task, "https://plantologyusa.com/products/hibiscus-standard-1"), null);
});


test('research discovery preferences do not deny account, community or arbitrary live source URLs',async()=>{
 const {AgentOrchestrator}=await import('./promptLoop');
 const task='Research useful participation and compare community rules';
 assert.equal(taskPrefersWebSearchFirst(task),true);
 const urls=['https://www.reddit.com/','https://www.reddit.com/user/me/','https://www.reddit.com/r/example/about/','https://example.test/account','https://independent.test/reports/current'];
 for(const agentEngine of ['cheap','openai-sdk'] as const){
  const agent:any=new AgentOrchestrator({task,agentEngine,model:'local-engine',browser:{isStarted:false} as any});
  for(const url of urls){assert.equal(shouldBlockBrowserNavigation(task,url),null);assert.equal(agent.browserToolPreflight('navigate',{url}),null);}
  for(const url of ['find discussions about websites','https://www.google.com/search?q=websites','https://www.bing.com/'])assert.match(agent.browserToolPreflight('navigate',{url}),/web_search/);
 }
});
