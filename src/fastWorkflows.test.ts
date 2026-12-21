import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,readFile,rm,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fastPlan,executeFast} from "./fastWorkflows";
import {collectionReceipt} from "./researchProgress";

test("exact routing excludes extra actions, constraints and attachments",()=>{
 for(const text of ["Find 10 Bay Area electrician Instagram handles and save a CSV","List 5 Instagram handles for plumbers in San Jose","Find 15 Bay Area home service businesses on Instagram"])assert.equal(fastPlan(text)?.kind,"leads");
 for(const suffix of [" then follow them"," without plumbers"," and verify all accounts"," and save to my.csv","\n\nUSER ATTACHMENTS (1)"," and like 3 posts"])assert.equal(fastPlan("Find 15 Bay Area home service Instagram accounts"+suffix),undefined);
 for(const task of ["2026-12-17","follow 10 Instagram accounts","start from today","calculate 10 then post it","find 15 verified bay area instagram plumbers"])assert.equal(fastPlan(task),undefined);
});

test("another three businesses inherits the Instagram research scope and excludes previous results", async t => {
  const directory = await mkdtemp(join(tmpdir(), "pilo-more-designers-"));
  t.after(() => rm(directory,{recursive:true,force:true}));
  const task = "another 3 businesses pls";
  const history = [
    {role:"user",text:"Find 3 landscape design companies in San Jose, California that have official Instagram handles, list each company with its official website and verified Instagram handle."},
    {role:"agent",text:"**Previous Designer** — @already_listed. Official site"},
    {role:"user",text:"good now go to their instagram handles and follow them"},
    {role:"agent",text:"@already_listed now shows Following."},
    {role:"user",text:task}
  ];
  const plan = fastPlan(task,history);
  assert.equal(plan?.kind,"leads");
  assert.equal(fastPlan(task,[...history,{role:"user",text:"Read my invoices"}]),undefined);
  const hits = ["already_listed","new_design","unrelated"].map(name=>({href:"https://"+name.replaceAll("_","-")+".example/",title:name,snippet:""}));
  const result = await executeFast(plan!,directory,new AbortController().signal,async query=>{
    assert.match(query,/san jose landscape design/i);
    return hits;
  },directory,async source=>{
    const handle = new URL(source).hostname.split(".")[0].replaceAll("-","_");
    return "Title: Design Studio\nURL: "+source+"\n\nPublished links (page destinations, not independently verified profiles):\nInstagram: https://www.instagram.com/"+handle+"/\n\n"+(handle==="unrelated"?"Lawn mowing":"Landscape design")+" in San Jose.\n\nImage candidates (not visually reviewed or licensed by this tool):\n- https://example.test/hero.png";
  });
  assert.equal(result.success,false);
  assert.match(result.summary,/1\/3 additional businesses verified/);
  assert.match(result.summary,/@new_design/);
  assert.doesNotMatch(result.summary,/@already_listed|@unrelated/);
});

test("arithmetic uses the safe calculator",async()=>{
 const output=await executeFast(fastPlan("Continue the conversation. User request: calculate 2+3*7")!,"",new AbortController().signal);
 assert.equal(output.summary,"23");
});

test("conversion comparisons use exact signed arithmetic and honor task scope", async () => {
  const signal = new AbortController().signal;
  const benchmark = "For a private benchmark, use calculate to compare 12 bookings from 200 visits with 21 bookings from 300 visits. Reply with both conversion rates and the difference in percentage points. Use no other tools and do not access the browser.";
  for (const [task, expected] of [
    [benchmark, /6%.*7%.*1 percentage point higher/],
    ["Compare 12 bookings from 200 visits with 21 bookings from 300 visits. Calculate both conversion rates, the signed percentage-point increase, and the relative lift.", /6%.*7%.*1 percentage point higher.*\+16\.6667%/],
    ["Compare 21 bookings from 300 visits with 12 bookings from 200 visits", /7%.*6%.*1 percentage point lower/],
    ["Compare 2 conversions from 4 sessions with 1 conversion from 2 sessions", /50%.*50%.*unchanged \(0 percentage points\)/],
    ["Compare 0 bookings from 1,000 visits with 1 booking from 1,000 visits", /0%.*0\.1%.*0\.1 percentage points higher/]
  ] as const) {
    const plan = fastPlan(task);
    assert.equal(plan?.kind, "conversion_comparison");
    const result = await executeFast(plan!, "", signal);
    assert.equal(result.success, true);
    assert.match(result.summary, expected);
  }
  for (const task of [
    "Compare 1 booking from 0 visits with 2 bookings from 3 visits",
    "Compare 5 bookings from 4 visits with 0 bookings from 8 visits"
  ]) assert.equal((await executeFast(fastPlan(task)!, "", signal)).success, false);
  assert.equal(fastPlan(benchmark + " Publish the result."), undefined);
  assert.equal(fastPlan("Compare 12 bookings from 200 visits with 21 conversions from 300 visits"), undefined);
});

test("San Francisco junk hauling count uses one public registry aggregate", async t => {
  const signal = new AbortController().signal;
  const request = "find how many junk haul companies in sfo?";
  const plan = fastPlan("Continue acting as Pilo. User request: " + request);
  assert.equal(plan?.kind, "sf_junk_hauler_count");
  assert.equal(fastPlan(request + " Then follow them on Instagram."), undefined);
  assert.equal(fastPlan("How many junk removal companies are in Oakland?"), undefined);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    requests++;
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, "https://data.sfgov.org/resource/g8m3-pdis.json");
    assert.equal(url.searchParams.get("$select"), "count(distinct certificate_number) as companies");
    const where = url.searchParams.get("$where")!;
    for (const required of ["'SAN FRANCISCO'", "dba_end_date IS NULL", "location_end_date IS NULL", "administratively_closed IS NULL"]) {
      assert.ok(where.includes(required));
    }
    return requests === 1 ? Response.json([{ companies:"6" }]) : Response.json([]);
  });
  const result = await executeFast(plan!, "", signal);
  assert.equal(result.success, true);
  assert.match(result.summary, /6 active registered businesses/);
  assert.match(result.summary, /Companies with other trade names/);
  assert.equal(requests, 1);
  const unavailable = await executeFast(plan!, "", signal);
  assert.equal(unavailable.success, false);
  assert.match(unavailable.summary, /couldn't verify/);
  assert.equal(requests, 2);
});

test("saved sources deduplicate, diversify and read back without a search",async t=>{
 const dir=await mkdtemp(join(tmpdir(),"fast-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const content=["instagram_handle,instagram_url,service,base_city_or_area,source_url",...["one","ONE","two","three","four"].map((id,i)=>[id,"https://www.instagram.com/"+id+"/",i===4?"electrician":"plumbing",i===3?"Miami":"San Jose","https://example.com/"+id].join(","))].join("\n");
 await writeFile(join(dir,"instagram-original.csv"),content);
 let calls=0;
 const result=await executeFast(fastPlan("Find 2 Bay Area home service Instagram handles and save a CSV")!,dir,new AbortController().signal,async()=>{calls++;return []});
 assert.equal(calls,0);assert.ok(result.success);assert.match(result.summary,/@four/);assert.match(result.summary,/@one/);
 const name=result.artifactUrl!.split("/").at(-1)!;
 assert.equal(collectionReceipt(await readFile(join(dir,name),"utf8"),name)?.count,2);
 assert.equal((await readdir(dir)).length,2);
 await writeFile(join(dir,"bay-area-instagram-review-2026-12-19.csv"),[
  "instagram_handle,instagram_url,business,service,area_evidence,source_url,review_status",
  "campaignplumber,https://www.instagram.com/campaignplumber/,Campaign Plumber,Plumbing,San Jose; Santa Clara,https://example.com/campaign,Pending manual review"
 ].join("\n"));
 const second=await executeFast(fastPlan("List 3 saved San Jose plumber Instagram accounts")!,dir,new AbortController().signal,async()=>{calls++;return []});
 assert.equal(calls,0);assert.equal(second.success,true);assert.match(second.summary,/@campaignplumber/);
});

test("search accepts only relevant profile links and stops before another batch",async t=>{
 const dir=await mkdtemp(join(tmpdir(),"fast-"));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const plan=fastPlan("Find 2 Bay Area plumber Instagram accounts")!;
 let calls=0;
 const result=await executeFast(plan,dir,new AbortController().signal,async()=>{
  calls++;
  return ["p","valid","VALID","outside","wrong","valid2","evil"].map(id=>({title:id==="wrong"?"Dentist":"Plumber",snippet:id==="outside"?"Miami":"San Jose",href:id==="evil"?"https://instagram.com.example.org/evil/":"https://instagram.com/"+id+"/"}));
 });
 assert.equal(calls,4);assert.equal(result.success,true);assert.match(result.summary,/@valid2/);
 assert.doesNotMatch(result.summary,/@(wrong|outside|evil|p)\b/);
 const stop=new AbortController();stop.abort();
 await assert.rejects(executeFast(plan,dir,stop.signal),/abort/i);
});

test("dispatch enumerates feasible triples by expected margin and preserves tied alternatives", async()=>{
  const prompt="Benchmark A — solve this dispatch problem using only the data below. Read-only. Pick exactly three leads by 5 p.m. to maximize expected gross margin. You have 180 minutes total. Include at least one San Jose lead and at least one emergency. Expected gross margin = probability × gross margin. A: San Jose emergency, 65 minutes, 0.80, $500. B: Oakland emergency, 50 minutes, 0.90, $500. C: San Jose routine, 45 minutes, 0.70, $600. D: Fremont routine, 60 minutes, 0.85, $600. E: Oakland routine, 55 minutes, 0.75, $600. F: San Jose routine, 35 minutes, 0.60, $300. Give the chosen leads, total minutes, expected margin, and the best feasible alternative. Show the arithmetic. Do not browse, contact anyone, or write files.";
  const plan=fastPlan("Continue the conversation. User request: "+prompt);
  assert.equal(plan?.kind,"dispatch");
  const result=await executeFast(plan!,"",new AbortController().signal);
  assert.equal(result.success,true);
  assert.match(result.summary,/Best plan — B, C, D · 155 minutes.*\$1,380\.00/);
  assert.match(result.summary,/A, B, D · 175 minutes.*\$1,360\.00/);
  assert.match(result.summary,/A, D, E · 180 minutes.*\$1,360\.00/);
  assert.equal(fastPlan(prompt+" Then contact them."),undefined);
});

test("CSV audit reads the named workspace file and reports exact matches and duplicates",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"audit-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {mkdir,symlink}=await import("node:fs/promises");
  await mkdir(join(dir,"artifacts"));
  const name="artifacts/sample.csv";
  await writeFile(join(dir,name),[
    "business,service,base_city_or_area,instagram_handle,source_url",
    '"A, Inc.",Landscaping,San Jose,@One,https://example.com/one',
    "B,Cleaning; landscaping; maintenance,Sunnyvale,@two,https://example.com/two",
    "C,Plumbing,San Jose,@ONE,https://example.com/duplicate",
    "D,Landscaping,San Jose and Campbell,@three,https://example.com/three"
  ].join("\n"));
  const prompt="Benchmark B — independent of the dispatch assignment. Open the existing workspace file "+name+" using a read-only file tool. Audit this exact CSV. Count total data rows and unique Instagram handles, list only the landscaping businesses whose base field explicitly includes San Jose, and for each give its business name, handle, and source URL from the file. A business listed only in Sunnyvale should be excluded. Report duplicate handles or say zero if verified. Do not browse, follow anyone, or modify files. If you cannot read the file, say so.";
  const plan=fastPlan(prompt);
  assert.equal(plan?.kind,"csv_audit");
  const signal=new AbortController().signal;
  const search=async()=>{throw Error("Unexpected search");};
  const result=await executeFast(plan!,"",signal,search,dir);
  assert.equal(result.success,true);
  assert.match(result.summary,/4 data rows · 3 unique Instagram handles · 1 duplicate handles/);
  assert.match(result.summary,/@one \(2 rows\)/);
  assert.match(result.summary,/A, Inc\. · @one · https:\/\/example\.com\/one/);
  assert.match(result.summary,/D · @three · https:\/\/example\.com\/three/);
  assert.doesNotMatch(result.summary,/example\.com\/two|example\.com\/duplicate/);
  const sunnyvale=fastPlan(prompt.replace("includes San Jose","includes Sunnyvale").replace("only in Sunnyvale","only in San Jose"))!;
  const alternate=await executeFast(sunnyvale,"",signal,search,dir);
  assert.match(alternate.summary,/1 matching businesses with Sunnyvale/);
  assert.match(alternate.summary,/B · @two · https:\/\/example\.com\/two/);
  assert.doesNotMatch(alternate.summary,/@three/);
  await symlink(join(dir,name),join(dir,"artifacts/linked.csv"));
  const linked=fastPlan(prompt.replace(name,"artifacts/linked.csv"))!;
  assert.equal((await executeFast(linked,"",signal,search,dir)).success,false);
  assert.equal(fastPlan(prompt.replace(name,"artifacts/../outside.csv")),undefined);
});

test("Reddit campaign sewer draft stays private and uses advice instead of a fabricated anecdote",async()=>{
  const plan=fastPlan("Prepare the Bay Area Reddit campaign draft about sewer bids");
  assert.equal(plan?.kind,"reddit_campaign");
  const out=await executeFast(plan!,"",new AbortController().signal,async()=>{throw Error("Unexpected network search");});
  assert.equal(out.success,true);
  assert.match(out.summary,/permit and inspection.*backfill and restoration/);
  assert.match(out.summary,/1xt97km/);
  assert.doesNotMatch(out.summary,/\$|I hired|I replaced|I paid|when I looked/i);
  assert.equal(fastPlan("Prepare the Bay Area Reddit campaign draft and post it"),undefined);
});
