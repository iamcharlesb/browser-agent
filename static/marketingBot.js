(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PiloMarketing = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  var names = ['Instagram Follower Growth','Reddit Community Growth','SEO Specialist','Blog Writer','LinkedIn Growth','Ads Specialist (Google, Meta & more)','Ads Specialist','Paid Media & Performance Marketing Specialist','Product Marketing','Chief Marketing Officer','Funnel Specialist','Competitor Intelligence','X / Grok Trend Researcher','Cold Email Outreach','Influencer'];
  var profiles = ['instagram','reddit','seo','blog-writer','linkedin','paid-media','product-marketing','chief-marketing-officer','funnel','competitor-intelligence','x-grok-trend-researcher','email','influencer'];
  var preset = {name:'Marketing',profileId:'marketing',color:'#f97316',shape:'character-marketing',summary:'Social, SEO, content, ads, funnels & campaign execution.',description:'One marketing owner for Instagram, Reddit, LinkedIn, trends, SEO/GEO/AEO, articles, email, ads, competitor research, positioning, brand voice, conversion funnels and campaign planning. Complete assignments with the actual browser, research, writing, analytics and local artifact tools. Retrieve channel playbooks on demand. Track owners, deadlines, evidence and outcomes; respect existing task permissions and budgets.'};
  function key(value) { return String(value || '').trim().toLowerCase(); }
  function legacy(bot) { return !!bot && bot.kind !== 'huddle' && (names.some(function(n){return key(n)===key(bot.name);}) || profiles.indexOf(bot.profileId)>=0); }
  function migrate(bots, suppressed) {
    var old=bots.filter(function(bot){return !bot.deleted && legacy(bot);});
    var marketing=bots.find(function(bot){return !bot.deleted && (bot.profileId==='marketing'||key(bot.name)==='marketing');});
    if (!old.length && !marketing) return {bots:bots,marketing:null,changed:false};
    if (!marketing && suppressed) return {bots:bots,marketing:null,changed:false};
    var changed=false;
    if (!marketing) {marketing=Object.assign({id:'pilo-marketing',transcript:[],createdAt:Date.now()},preset);bots.push(marketing);changed=true;}
    if (marketing.profileId!=='marketing') {marketing.profileId='marketing';changed=true;}
    old.forEach(function(bot){if(bot.mergedInto!==marketing.id){bot.mergedInto=marketing.id;changed=true;}});
    return {bots:bots,marketing:marketing,changed:changed};
  }
  function taskSummary(bots, marketingId, records) {
    function list(value){return Array.isArray(value)?value:[];}
    records = records || {};
    var sources = bots.filter(function(bot){return !bot.deleted && bot.mergedInto === marketingId;});
    var owner = bots.find(function(bot){return bot.id===marketingId;});
    var owners = sources.map(function(bot){return bot.name;}).concat(owner ? [owner.name] : ['Marketing']);
    function belongs(name){return owners.indexOf(name)>=0 || names.some(function(n){return key(n)===key(name);});}
    function text(value){var t=String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();var i=t.lastIndexOf('User request:');return i<0?t:t.slice(i+13).trim();}
    var tasks=[], seen=new Set(), represented=new Set();
    function add(item){item.task=text(item.task);if(!item.task||seen.has(item.type+':'+item.id))return;seen.add(item.type+':'+item.id);represented.add(key(item.bot)+':'+key(item.task));tasks.push(item);}
    list(records.schedules).filter(function(t){return belongs(t.botName);}).forEach(function(t){add({id:t.id,type:'Schedule',bot:t.botName,task:t.task,status:t.status||'scheduled',nextRunAt:t.nextRunAt});});
    list(records.workflows).forEach(function(w){list(w.tasks).filter(function(t){return belongs(t.botName);}).forEach(function(t){add({id:w.id+':'+t.id,type:'Workflow',bot:t.botName,task:t.task,status:t.status||'draft'});});});
    list(records.jobs).forEach(function(j){var i=j.input||{};if(!belongs(i.botName)||i.scheduleId||(i.workflowId&&i.workflowTaskId))return;add({id:j.id,type:'Job',bot:i.botName,task:i.task,status:j.status||'queued'});});
    var messages=0, instructions=0, artifacts=new Set();
    sources.forEach(function(bot){
      if(bot.description||bot.ownerInstructions)instructions++;
      list(bot.assignments).forEach(function(t,i){add({id:t.id||bot.id+':assignment:'+i,type:'Saved assignment',bot:bot.name,task:t.task||t.instruction||t.title,status:t.status||'unverified'});});
      list(bot.transcript).forEach(function(turn,i){
        messages++;
        var raw=String(turn.html||turn.text||'');
        (raw.match(/\/(?:api\/)?artifacts\/[^\s"'<>\)]+/g)||[]).forEach(function(url){artifacts.add(url);});
        var task=text(raw);
        if(turn.role==='user' && /\b(?:write|draft|create|generate|build|audit|review|research|analy[sz]e|check|find|design|plan|prepare|publish|post|schedule|improve|fix|preserve|can you|could you|please)\b/i.test(task) && !/^(?:try again|retry|now|continue|yes|okay|ok)[?.! ]*$/i.test(task) && !represented.has(key(bot.name)+':'+key(task)))add({id:bot.id+':chat:'+i,type:'Previous chat',bot:bot.name,task:task,status:'unverified'});
      });
    });
    return {sources:sources.map(function(bot){return {id:bot.id,name:bot.name};}),messageCount:messages,instructionCount:instructions,artifactCount:artifacts.size,tasks:tasks};
  }
  return {preset:preset,names:names,profiles:profiles,taskSummary:taskSummary,isLegacy:legacy,migrate:migrate,announcement:'We’ve merged Instagram, Reddit, SEO, content, ads, funnels and our other marketing capabilities into one Marketing bot. Your previous chats and assignments are preserved. Continue your marketing work here.'};
});
