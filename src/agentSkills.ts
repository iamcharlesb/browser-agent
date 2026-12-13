import { redactSecrets } from "./security";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve, relative, isAbsolute } from "node:path";

const skillTopics: Record<string, RegExp> = {
  SEO_Specialist: /\b(seo|search console|organic search|canonical url|backlinks|keyword research)\b/i,
  Marketing: /\b(marketing|campaign|instagram|reddit|newsletter|go-to-market|gtm)\b/i,
  Website_Designer: /\b(website design|landing page|design reference|clone this design|web design|hero section)\b/i,
  Founder_Operator: /\b(analytics|ga4|founder|strategy|business performance|kpi|okr)\b/i,
  The_Systems_Architect: /\b(code|codebase|debug|refactor|implement|developer|repository|architecture)\b/i,
  The_Engineering_Craftsman: /\b(code review|performance|profiling|clean code|testing strategy|maintainability)\b/i,
  Local_Terminal_DevOps_Bot: /\b(devops|docker|kubernetes|ci\/cd|systemd|deployment|bash|shell script)\b/i,
  Product_Manager: /\b(prd|product roadmap|user stories|feature spec|prioritization|product management)\b/i,
  Product_Marketing: /\b(positioning|messaging|launch plan|battlecard|product marketing)\b/i,
  Chief_Marketing_Officer: /\b(cmo|marketing leadership|brand strategy|demand gen|marketing budget)\b/i,
  Blog_Writer: /\b(blog post|article|long-form content|editorial|write a post)\b/i,
  Resume_Bot: /\b(resume|cv|cover letter|ats|job application)\b/i,
  Wall_Street_Analyst: /\b(earnings|valuation|dcf|10-k|stock analysis|equity research)\b/i,
  Goldman_Sachs_Analyst: /\b(financial model|investment banking|m&a|pitch deck|comps)\b/i,
  Upwork: /\b(upwork|freelance proposal|upwork profile)\b/i,
  Fiverr: /\b(fiverr|gig description|fiverr seller)\b/i,
  LinkedIn_Growth: /\b(linkedin|thought leadership|linkedin post|linkedin outreach)\b/i,
  Instagram_Follower_Growth: /\b(instagram reels|instagram growth|ig followers|carousel post)\b/i,
  Reddit_Community_Growth: /\b(subreddit|reddit post|reddit marketing|reddit community)\b/i,
  UX_Psychology_Conversion_Expert: /\b(cro|conversion rate|ux audit|onboarding flow|friction|usability)\b/i,
  Paid_Media_Performance_Marketing_Specialist: /\b(google ads|meta ads|paid media|roas|cac|ppc|ad creative)\b/i,
  Funnel_Specialist: /\b(sales funnel|lead magnet|drip sequence|email funnel|landing funnel)\b/i,
  Competitor_Intelligence: /\b(competitor analysis|competitive landscape|teardown|competitor intelligence)\b/i,
  Demo_Director: /\b(product demo|demo video|walkthrough script|screen recording)\b/i,
  EB1A_Research_Agent: /\b(eb1a|eb-1a|extraordinary ability|uscis|kazarian)\b/i,
  GIF_Animator: /\b(gif|animated svg|lottie|motion graphic|animation)\b/i,
  News: /\b(latest news|news briefing|headlines|current events)\b/i,
  X_Grok_Trend_Researcher: /\b(x trends|twitter trends|viral topics|trending on x)\b/i,
  YouTube_Concept_Code_Learner: /\b(youtube video|youtube tutorial|video summary)\b/i,
  The_Neural_Architect: /\b(llm|fine-tuning|rag|embeddings|evals|machine learning|neural)\b/i,
  The_Revenue_Architect: /\b(direct response|copywriting|sales page|cold email|revenue)\b/i,
  The_Value_Architect: /\b(pricing|offer design|unit economics|packaging|monetization)\b/i,
  Technical_Program_Manager: /\b(tpm|program plan|milestones|risk register|cross-functional)\b/i
};

export function agentSkills(root = process.env.BROWSER_AGENT_PROFILE_DIR || resolve(__dirname, "..")) {
  const directory = join(root, "agents");
  if (!existsSync(directory)) return [];
  const base = realpathSync(directory);
  return readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !["Pilo", "Primary_Bot"].includes(entry.name) &&
      /^[A-Za-z0-9_-]+$/.test(entry.name) && existsSync(join(base, entry.name, "AGENTS.md")))
    .map(entry => ({ id: entry.name, name: entry.name.replaceAll("_", " ") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function findSkillByQuery(available: Array<{ id: string; name: string }>, query: string) {
  const normalized = query.trim().toLowerCase();
  const slug = normalized.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return available.find(skill =>
    skill.id === query ||
    skill.id.toLowerCase() === normalized ||
    skill.id.toLowerCase() === slug ||
    skill.name.toLowerCase() === normalized
  );
}

export function skillCatalogSummary(root = process.env.BROWSER_AGENT_PROFILE_DIR || resolve(__dirname, "..")): string {
  const skills = agentSkills(root);
  if (!skills.length) return "";
  return skills.map(skill => skill.id).join(", ");
}

/** Specific channel and deliverable matches beat umbrella terms like "campaign". */
export function matchingSkills(task: string, root: string) {
  return agentSkills(root).map(skill => {
    const named = new RegExp("\\b" + skill.name + "\\b", "i").exec(task);
    const topic = skillTopics[skill.id]?.exec(task);
    const match = named || topic;
    const priority = skill.id === "Marketing" ? 1 : named ? 3 : 2;
    return {skill, priority, index: match?.index ?? -1};
  }).filter(hit => hit.index >= 0)
    .sort((a,b) => b.priority - a.priority || a.index - b.index)
    .map(hit => hit.skill);
}

export function pickAgentSkill(task: string, requested: string | undefined, root: string) {
  return requested ? findSkillByQuery(agentSkills(root), requested) : matchingSkills(task, root)[0];
}

export function readAgentSkill(id: string, offset = 0, root = process.env.BROWSER_AGENT_PROFILE_DIR || resolve(__dirname, "..")) {
  const skill = findSkillByQuery(agentSkills(root), id);
  if (!skill || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Unknown skill or invalid offset.");
  const base = realpathSync(root);
  const blocks = ["AGENTS.md", "playbook.md"].flatMap(name => {
    const filename = join(base, "agents", skill.id, name);
    if (!existsSync(filename)) return [];
    const resolved = realpathSync(filename);
    const child = relative(base, resolved);
    if (isAbsolute(child) || child.startsWith("..")) throw new Error("Skill file must remain inside the configured profile root.");
    return [redactSecrets(readFileSync(resolved, "utf8"))];
  });
  const text = blocks.join("\n\n");
  return {...skill, text:text.slice(offset, offset + 1600), nextOffset:offset + 1600 < text.length ? offset + 1600 : null};
}
