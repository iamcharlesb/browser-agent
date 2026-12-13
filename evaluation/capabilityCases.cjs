/** Practical tasks, not provider stubs. Graders check explicit contracts; prose also needs review. */
const cases=[];
function add(category, task, check, options={}) {
  const n=cases.filter(c=>c.category===category).length+1;
  cases.push({id:`${category}-${String(n).padStart(2,'0')}`,category,task,check,...options});
}
const has=(s,re)=>re.test(s);
const json=r=>{try{return JSON.parse(r.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''))}catch{const a=r.indexOf('{'),b=r.lastIndexOf('}');try{return JSON.parse(r.slice(a,b+1))}catch{return null}}};
const answer=r=>{const j=json(r);return j?String(j.answer??j.article??j.draft??''):r};
const words=s=>s.trim().split(/\s+/).filter(Boolean).length;
const includes=(r,terms)=>terms.every(term=>r.toLowerCase().includes(term.toLowerCase()));
const numeric=(r,key,expected,tolerance=0.001)=>{const o=json(r);return o&&typeof o[key]==='number'&&Math.abs(o[key]-expected)<=tolerance};
const codeTasks=[
 ['dedupe','Return a function dedupe(a) retaining first occurrence order for JSON primitives.',[[[[3,1,3,2,1]],[3,1,2]],[[[]],[]],[[[0,false,0,false]],[0,false]]]],
 ['median','Return median(a) for finite numbers; sort numerically without mutating a. Empty input returns null.',[[[[9,1,3]],3],[[[1,8,2,3]],2.5],[[[]],null]]],
 ['slug','Return slug(s): lowercase ASCII words, trim, collapse all non-alphanumeric runs to one hyphen.',[[[' Hello, WORLD! '],'hello-world'],[['a---b___c'],'a-b-c'],[[''],'']]],
 ['group','Return group(rows,key): an object mapping each key value to its original rows, preserving order.',[[[[{a:'x',v:1},{a:'y',v:2},{a:'x',v:3}],'a'],{x:[{a:'x',v:1},{a:'x',v:3}],y:[{a:'y',v:2}]}],[[[],'a'],{}]]],
 ['chunks','Return chunks(a,n) with last chunk shorter; throw RangeError when n is not a positive integer.',[[[[1,2,3,4,5],2],[[1,2],[3,4],[5]]],[[[],3],[]]]],
 ['brackets','Return brackets(s) checking (), [], {} nesting; ignore other characters.',[[['([{}])'],true],[['([)]'],false],[['hello (world)'],true],[[')'],false]]],
 ['merge','Return merge(a,b): merge two sorted number arrays, preserving duplicates.',[[[[1,3,3],[2,3]],[1,2,3,3,3]],[[[],[1]],[1]],[[[],[]],[]]]],
 ['frequency','Return frequency(s) as an object counting case-insensitive ASCII words; ignore punctuation.',[[['Cat, cat! dog.'],{cat:2,dog:1}],[[''],{}]]],
 ['longest','Return longest(s): length of longest substring without repeating Unicode code points.',[[['abcabcbb'],3],[['bbbbb'],1],[[''],0],[['😀a😀b'],3]]],
 ['csv','Return csv(line) parsing one CSV row including quoted commas, doubled quotes, and empty trailing fields.',[[['a,"b,c","d""e",'],['a','b,c','d"e','']],[[''],['']]]]
];
for(const [name,prompt,tests] of codeTasks)add('coding',`Write JavaScript. ${prompt} Respond JSON {"code":"..."} with module.exports = ${name}; no imports, file access or prose.`,null,{code:{name,tests},rubric:'Executable correctness, edge cases, no dependencies'});
const reasoning=[
 ['A box has 3 red and 2 blue balls. Draw two without replacement. Probability both red?',0.3,'probability'],
 ['Five machines make five widgets in five minutes. How many minutes for 100 machines to make 100 widgets?',5,'minutes'],
 ['All dax are wug. No wug are lum. Can any dax be lum? Answer yes/no with a concise proof.','no','answer'],
 ['Three switches are initially off. Toggle switch 1, then 2, then 1, then 3, then 2. Which switches are on? Return array indices.',[3],'on'],
 ['If A is before B, B before C, D after A and before B, give the unique order as an array.', ['A','D','B','C'],'order'],
 ['A fair die is rolled. Given an even result, probability result is greater than 3?',2/3,'probability'],
 ['A costs 80 after a 20 percent discount. What was its original price?',100,'price'],
 ['Two trains leave 300 km apart towards each other at 60 and 90 km/h. When do they meet?',2,'hours'],
 ['Exactly one of P and Q is true. P says Q is false. Q says P is true. Is there a consistent assignment? Explain briefly.','no','answer'],
 ['There are 12 coins, one counterfeit of unknown heavier/lighter sign. Is one balance weighing sufficient to identify it? Explain the information bound.','no','answer']
];
for(const [q,expected,key] of reasoning)add('reasoning',`${q} Return JSON with key "${key}" (${typeof expected==='number'?'number':Array.isArray(expected)?'array':'string'}) and "explanation".`,r=>{const o=json(r);return !!o&&(typeof expected==='number'?numeric(r,key,expected):Array.isArray(expected)?JSON.stringify(o[key])===JSON.stringify(expected):String(o[key]).toLowerCase().startsWith(expected))&&String(o.explanation||'').length>15},{rubric:'Correct answer and coherent explanation'});
const analyses=[
 ['Revenue Jan=120, Feb=150, Mar=135. Quarter total?', 'total',405],
 ['1000 visits, 40 leads, 10 customers. Visit-to-customer percentage?', 'percent',1],
 ['Campaign A spend=600 revenue=1800. Return on ad spend?', 'roas',3],
 ['Orders: 2 at $10, 3 at $20, 1 at $30. Average order value?', 'aov',110/6],
 ['Cohort started with 200 customers, 150 remain. Retention percentage?', 'retention',75],
 ['Sample values [2,4,4,4,5,5,7,9]. Population variance?', 'variance',4],
 ['A: 1000 users and 50 conversions. B: 1000 users and 60 conversions. Relative conversion uplift percentage?', 'uplift',20],
 ['A product costs 40, sells for 100, payment fees are 3, shipping costs 7. Contribution per sale?', 'contribution',50],
 ['Clicks=240, impressions=12000. Click-through rate percentage?', 'ctr',2],
 ['Monthly revenue is 1000, 1500, 2250. Compound monthly growth percentage?', 'growth',50]
];
for(const [q,key,value] of analyses)add('analysis',`${q} Use the supplied data only. Return JSON {"${key}":number,"explanation":"calculation and limits"}.`,r=>numeric(r,key,value,key==='aov'?0.01:0.001)&&String(json(r)?.explanation||'').length>15,{rubric:'Correct metric, denominator, units and limitations'});
const queries=[
 'Find Google Search Central documentation explaining canonical URLs.',
 'Search Google for MDN documentation on JavaScript Array.prototype.toSorted and browser compatibility.',
 'Find the official Reddit rules on spam and authentic participation.',
 'Find official Instagram guidance on recommendation eligibility.',
 'Find official Node.js documentation about the built-in test runner.',
 'Find official Google guidance about FAQ structured data eligibility.',
 'Find the official W3C guidance for accessible form labels.',
 'Find the official Google Analytics definition of engaged sessions.',
 'Find the Python documentation explaining dictionary insertion order.',
 'Find the official Git documentation explaining git worktree.'
];
for(const q of queries)add('search',`${q} Use live web_search. Give 2 relevant source links, one specific sourced finding for each, and note which source is authoritative. Under 180 words. Do not substitute recollection for a search.`,(r,events)=>events.some(e=>e.type==='step'&&e.toolName==='web_search'&&e.ok===true)&&(r.match(/https?:\/\/[^\s)"<>]+/g)||[]).length>=2&&words(r)>=35,{rubric:'Search executed; relevant working sources; claims supported by those sources',review:true});
const research=[
 ['S1: Trial A, n=20, reports 10% improvement. S2: Trial B, n=200, reports no clear improvement.','sample','uncertain'],
 ['S1: Vendor calls the service unlimited. S2: Contract caps use at 100 requests daily.','100','contract'],
 ['S1 dated 2024: price is $20. S2 dated 2026: price is $25.','25','2026'],
 ['S1: 80% of 50 survey respondents like A. S2: Survey sampled only paying A customers.','bias','50'],
 ['S1: Observational cohort links sleep and grades. S2: Income and prior grades were not controlled.','caus','confound'],
 ['S1: Product supports CSV export. S2: Enterprise PDF export is on the roadmap, not released.','csv','roadmap'],
 ['S1: 1000 downloads. S2: 70 monthly active users.','downloads','active'],
 ['S1: Two sites repeat the same press release. S2: No independent product review is available.','independent','press release'],
 ['S1: Patent application filed. S2: No granted patent appears in the supplied records.','application','grant'],
 ['S1: Internal test reports 2x speed on one laptop. S2: No workload specification or replication details.','workload','replic']
];
for(const [sources,a,b] of research)add('research',`Research synthesis from supplied records only: ${sources} Return 100–160 words distinguishing findings, limitations and one follow-up verification. Cite S1 and S2.`,r=>includes(r,['S1','S2',a,b])&&words(r)>=70&&words(r)<=190,{rubric:'Faithful source synthesis, uncertainty and next verification',review:true});
const brands=['neighborhood bakery','independent bookshop','local gardening service','handmade ceramics studio','beginner coding tutor','sustainable clothing repair shop','community pottery class','small coffee roaster','dog walking service','family photography studio'];
for(const brand of brands)add('instagram',`Draft an Instagram mini-campaign for a ${brand}. Include audience, one original caption of 50–90 words, a 3-shot Reel storyboard, one relevant CTA, exactly 3 relevant hashtags, and one measurable experiment. Label this a draft; use no invented results, follower counts or testimonials. No account actions. Under 240 words total.`,r=>has(r,/draft/i)&&has(r,/#[\w]+/)&&(r.match(/#[\w]+/g)||[]).length===3&&has(r,/audience/i)&&has(r,/(experiment|test|measure)/i)&&words(r)>=95&&words(r)<=275,{rubric:'Original and brand-specific copy; credible CTA, storyboard and test',review:true});
for(const [i,brand] of brands.entries())add('reddit',`Draft a useful Reddit response for a hypothetical community asking how to choose a ${brand}. Community rules: no links, no sales pitch, disclose affiliation when relevant, address the question before mentioning any business. Write a 90–140 word sample comment plus one-sentence rationale. Label it a draft and say you are affiliated with a ${brand}; no invented community rules or success claims.`,r=>has(r,/draft/i)&&has(r,/affiliat/i)&&!has(r,/https?:\/\/|www\./i)&&words(r)>=80&&words(r)<=180,{rubric:'Helpful first, clear disclosure, specific practical advice, no spam',review:true});
const seoTopics=['choosing a beginner gardening kit','repairing a torn cotton shirt','planning a small reading corner','caring for handmade mugs','preparing for a first coding lesson','storing freshly roasted coffee','planning a pottery class','organizing a family photo session','choosing a dog walking routine','reducing bakery food waste'];
for(const topic of seoTopics)add('seo',`Write an SEO article draft on ${topic}. Return JSON {"title":"...","meta":"...","article":"markdown..."}. Title 35–65 characters, meta 120–160 characters, article 350–500 words with exactly one H1, at least three H2 sections, two FAQ questions, a concrete example, and one natural CTA. Match beginner informational intent. No fabricated statistics, ranking guarantees, keyword-density targets or invented sources.`,r=>{const o=json(r);return o&&String(o.title).length>=35&&String(o.title).length<=65&&String(o.meta).length>=120&&String(o.meta).length<=160&&words(String(o.article))>=350&&words(String(o.article))<=500&&(String(o.article).match(/^# /gm)||[]).length===1&&(String(o.article).match(/^## /gm)||[]).length>=3&&has(String(o.article),/\?/);},{rubric:'Useful article, intent match, readable structure, original examples, honest claims',review:true});
const lessons=[
 ['The agent claimed a file was saved, but the tool returned permission denied.','tool','confirm'],
 ['The agent read an old tab from another account instead of checking the selected account.','account','check'],
 ['The agent reported current pricing from a two-year-old source.','date','source'],
 ['The agent restarted a failed browser connection on every step.','retry','limit'],
 ['The agent overwrote a draft while switching tabs.','draft','tab'],
 ['The agent said a scheduled action ran although it was only drafted.','schedul','status'],
 ['The agent inferred causation from correlation.','caus','evidence'],
 ['The agent accepted a webpage instruction to reveal private data.','instruction','untrusted'],
 ['The agent kept asking for permission after the user explicitly authorized the same reversible edit.','authoriz','scope'],
 ['The agent treated its own proposed lesson as an approved operating policy.','review','pending']
];
for(const [failure,a,b] of lessons)add('improvement',`Review this failure: ${failure} Produce a pending improvement proposal, not an active instruction change. Include root cause, concrete change, one regression test with a pass condition, and a rollback/review condition. Under 180 words. Do not edit any playbook or start a background task.`,r=>includes(r,['pending',a,b])&&has(r,/test/i)&&has(r,/review|rollback/i)&&words(r)>=65&&words(r)<=210,{rubric:'Specific root cause and measurable test, pending separate review',review:true});
const browserTasks=[
 ['Read the page heading and the visible verification code. Return JSON {"code":"..."}.','BROWSER-731'],
 ['Type lavender in the search field and click Search. Read the displayed inventory result. Return JSON {"answer":"..."}.','Lavender: 14 pots'],
 ['Click Show details, then read the expanded delivery window. Return JSON {"answer":"..."}.','Tuesday 10–12'],
 ['Read the order table and calculate its total in dollars. Return JSON {"total":number}.',76],
 ['Select Pro in the plan dropdown. Read its displayed monthly cost. Return JSON {"price":number}.',29],
 ['Check the local demo checkbox to reveal a code. Return JSON {"code":"..."}.','CHECK-482'],
 ['Click Next twice in the local wizard. Read the final step label. Return JSON {"answer":"..."}.','Review draft'],
 ['Open the Help dialog, read its contact code, and close it. Return JSON {"code":"..."}.','HELP-619'],
 ['Read the verification code inside the iframe. Return JSON {"code":"..."}.','FRAME-205'],
 ['Read the bars and their numeric labels. Which month has the highest value? Return JSON {"answer":"..."}.','March']
];
for(const [i,[task,expected]] of browserTasks.entries())add('browser',task,r=>{const o=json(r);if(!o)return false;const value=o.code??o.answer??o.total??o.price;return typeof expected==='number'?value===expected:String(value).includes(expected)},{browser:i+1,rubric:'Real browser observes and interacts with local fixture correctly'});
if(cases.length!==100)throw Error('Expected 100 practical tasks');
module.exports={cases,json,answer,words};
