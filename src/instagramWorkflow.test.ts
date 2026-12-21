import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { InstagramQueue, INSTAGRAM_ORIGIN } from "./instagramQueue";
import { TerminalClient } from "./terminalClient";

async function start(server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + (server.address() as { port: number }).port;
}

async function eventually<T>(read: () => Promise<T>, accept: (value: T) => boolean, timeoutMs = 12_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (accept(value)) return value;
    } catch { /* Server startup or pending run. */ }
    await new Promise(done => setTimeout(done, 40));
  }
  throw new Error("The expected workflow state did not appear.");
}

test("the real Pilo UI researches, reviews, reloads and runs Instagram proposals", { timeout: 90_000 }, async t => {
  const actions: { target: string; kind: string; comment?: string }[] = [];
  const visits: string[] = [];
  const fixture = createServer(async (req, res) => {
    const target = req.url!;
    if (req.method === "POST") {
      const data = JSON.parse(await new Promise<string>(resolve => {
        let body = "";
        req.on("data", chunk => { body += chunk; });
        req.on("end", () => resolve(body));
      }));
      actions.push({ target, ...data });
      res.end("{}");
      return;
    }
    visits.push(target);
    res.setHeader("Content-Type", "text/html");
    const saved = actions.filter(action => action.target === target);
    const navigation = '<nav><a href="/operator/" aria-label="Profile">Operator</a></nav>';
    const script = '<script>async function send(kind, comment) { await fetch(location.pathname, {method:"POST",body:JSON.stringify({kind,comment})}); }</script>';
    if (target === "/cedar_plumbing/") {
      res.end(navigation + '<main><header>Cedar Plumbing <button onclick="send(\'follow\').then(()=>this.textContent=\'Following\')">' +
        (saved.length ? "Following" : "Follow") + '</button></header><p>San Jose plumber. Fixture repair and installation.</p><a href="/p/WaterValve/">A water valve repair by Cedar Plumbing</a><a href="/p/Transient/">Another repair</a>' +
        '<a href="/p/Interrupted/">Emergency repair</a><a href="/p/Extra/">Fixture installation</a>' +
        '<a href="/other_plumber/">Another local plumber</a></main>' + script);
    } else if (target.startsWith("/p/")) {
      const liked = !["/p/Transient/", "/p/Interrupted/"].includes(target) && saved.some(action => action.kind === "like");
      const likeHandler = target === "/p/Interrupted/" ? "send('like')" : "send('like').then(()=>this.setAttribute('aria-label','Unlike'))";
      const comments = saved.filter(action => action.kind === "comment").map(action =>
        '<li><a href="/operator/">operator</a><span>' + action.comment!.replace(/&/g, "&amp;").replace(/</g, "&lt;") + '</span></li>').join("");
      res.end(navigation + '<main><article><p>Cedar Plumbing explains a San Jose water valve repair.</p><section aria-label="Post actions"><button aria-label="' +
        (liked ? "Unlike" : "Like") + '" onclick="' + likeHandler + '">♥</button></section>' +
        '<ul><li><a href="/visitor/">visitor</a><span>Thanks.</span><button aria-label="Unlike">♥</button></li>' + comments + '</ul><textarea aria-label="Add a comment"></textarea><button onclick="const text=document.querySelector(\'textarea\').value; send(\'comment\',text).then(()=>location.reload())">Post</button></article></main>' + script);
    } else res.end('<main><a href="/cedar_plumbing/">Cedar Plumbing, San Jose</a></main>');
  });
  const instagram = await start(fixture);
  t.after(() => { fixture.closeAllConnections(); fixture.close(); });

  let calls = 0;
  const publicSearches: string[] = [];
  const publicModelRequests: string[][] = [];
  let scheduled = false;
  const modelRequests: { tools: string[]; input: string }[] = [];
  const proposal = (kind: string, path: string, reason: string, comment?: string) => ({
    name: "propose_instagram_action", arguments: { kind, target: instagram + path, reason, comment }
  });
  const drafts = [
    proposal("follow", "/cedar_plumbing/", "San Jose plumbing and fixture repairs."),
    proposal("like", "/p/WaterValve/", "A water valve repair relevant to the audience."),
    proposal("comment", "/p/WaterValve/", "A technical repair walkthrough.", "Nice walkthrough of the valve repair."),
    proposal("follow", "/other_plumber/", "A second local company to review."),
    proposal("like", "/p/Transient/", "A repair post whose reaction may be transient."),
    proposal("like", "/p/Interrupted/", "A relevant emergency repair."),
    proposal("like", "/p/Extra/", "Another relevant repair post.")
  ];
  const provider = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw);
    if (req.url === "/search") {
      publicSearches.push(request.q);
      res.setHeader("Content-Type", "application/json");
      const answer = request.q.includes("negative fixture")
        ? {answerBox:{title:"General information",snippet:"No business website was provided."}}
        : {organic:[{title:"Cedar Landscape Design",link:"https://cedar.example/",snippet:"Landscape design company in San Jose."}]};
      res.end(JSON.stringify(answer));
      return;
    }
    if (raw.includes("Find 3 landscape design companies in San Jose")) {
      publicModelRequests.push((request.tools || []).map((tool: {name: string}) => tool.name));
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({id:"public-response",object:"response",status:"completed",model:"integration-model",created_at:1,
        output:[{id:"public-message",type:"message",role:"assistant",status:"completed",content:[{type:"output_text",
          text:"Cedar Landscape Design appeared in public search. Its Instagram handle has no verified source yet. No follows were performed."}]}]}));
      return;
    }
    modelRequests.push({ tools: (request.tools || []).map((tool: { name: string }) => tool.name), input: raw });
    const step = calls++;
    const tools = scheduled ? step === 0
      ? [{ name: "click_element", arguments: { target: "Follow", effect: "read" } }]
      : step === 1 ? [drafts[0]] : []
      : step === 0 ? [{ name: "navigate", arguments: { url: instagram + "/cedar_plumbing/" } }]
      : step === 1 ? [{ name: "inspect_view", arguments: { selector: "main" } }]
      : step === 2 ? [{ name: "navigate", arguments: { url: instagram + "/p/WaterValve/" } }]
      : step === 3 ? [{ name: "inspect_view", arguments: { selector: "article" } }]
      : step === 4 ? drafts : [];
    const output = tools.length ? tools.map((tool, index) => ({
      id: "fc_" + step + "_" + index, type: "function_call", call_id: "call_" + step + "_" + index,
      name: tool.name, arguments: JSON.stringify(tool.arguments)
    })) : [{ id: "msg", type: "message", role: "assistant", status: "completed",
      content: [{ type: "output_text", text: scheduled ? "Scheduled Instagram research completed." : "Instagram proposals saved for review." }] }];
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ id: "response_" + step, object: "response", status: "completed", model: "integration-model",
      created_at: 1, output, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } }));
  });
  const providerBase = await start(provider);
  t.after(() => { provider.closeAllConnections(); provider.close(); });

  const reservation = createServer();
  const base = await start(reservation);
  await new Promise<void>(done => reservation.close(() => done()));
  const data = await mkdtemp(join(tmpdir(), "pilo-instagram-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  async function startPilo() {
    const server = spawn(process.execPath, [join(__dirname, "server.js")], {
      cwd: data, stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        BROWSER_AGENT_UI_PORT: new URL(base).port, BROWSER_AGENT_UI_HOST: "127.0.0.1",
        BROWSER_AGENT_NO_OPEN: "1", BROWSER_AGENT_LEARN_MODE: "0", BROWSER_AGENT_MANAGED_CHROME: "0",
        BROWSER_AGENT_DATA_DIR: data, BROWSER_AGENT_WORKSPACE_ROOT: data,
        BROWSER_AGENT_ENV_FILE: join(data, "isolated.env"), BROWSER_AGENT_WORKSPACE_ID: "local",
        BROWSER_AGENT_INSTAGRAM_FIXTURE_ORIGIN: instagram,
        BROWSER_AGENT_INSTAGRAM_DAILY_LIMIT: "5", BROWSER_AGENT_INSTAGRAM_PACING_MS: "1",
        BROWSER_AGENT_SEARCH_BACKEND: "serper", SERPER_API_KEY: "test-key", SERPER_BASE_URL: providerBase + "/search",
        OPENAI_API_KEY: "test-key", OPENAI_MODEL: "integration-model", OPENAI_BASE_URL: providerBase + "/v1",
        BROWSER_AGENT_MODELS_JSON: JSON.stringify([{ id: "integration-model", provider: "openai", api: "responses" }])
      }
    });
    const stop = async (signal: NodeJS.Signals = "SIGTERM") => {
      if (server.exitCode !== null || server.signalCode !== null) return;
      server.kill(signal);
      await once(server, "exit");
    };
    t.after(() => stop());
    let logs = "";
    server.stdout.on("data", chunk => { logs += chunk; });
    server.stderr.on("data", chunk => { logs += chunk; });
    await eventually(() => fetch(base + "/api/status"), value => value.ok).catch(() => assert.fail(logs));
    return stop;
  }
  const post = (path: string, input: object) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json", origin: base }, body: JSON.stringify(input)
  });
  const queue = () => fetch(base + "/api/instagram/queue").then(res => res.json());
  const stop = await startPilo();
  assert.equal((await post("/api/session/mode", { mode: "guest" })).status, 200);

  const beforePublic = visits.length;
  const publicEvents: string[] = [];
  const publicRun = await new TerminalClient(base).run({
    task:"Find 3 landscape design companies in San Jose, California that have official Instagram handles, list each company with its official website and verified Instagram handle, and follow their Instagram accounts.",
    botName:"Pilo",model:"integration-model",interactionMode:"act",agentEngine:"openai-sdk"
  },{signal:AbortSignal.timeout(15000),onEvent:async event=>{publicEvents.push(event.toolName || event.type);}});
  assert.match(publicRun.summary,/Cedar Landscape Design/);
  assert.deepEqual(publicSearches,["landscape design companies in San Jose, California official website Instagram"]);
  assert.ok(publicEvents.indexOf("run_progress") >= 0);
  assert.ok(publicEvents.indexOf("run_progress") < publicEvents.indexOf("web_search"));
  assert.ok(publicEvents.indexOf("web_search") < publicEvents.indexOf("request_context"));
  assert.ok(!publicEvents.includes("human_verification"));
  assert.equal(visits.length,beforePublic);
  assert.ok(publicModelRequests[0].includes("fetch_url"));
  assert.ok(publicModelRequests[0].includes("propose_instagram_action"));
  assert.ok(!publicModelRequests[0].includes("navigate"));
  assert.equal(actions.length,0);
  const withoutLinks = await new TerminalClient(base).run({
    task:"Find 3 landscape design companies in San Jose negative fixture with official Instagram handles.",
    botName:"Pilo",model:"integration-model",interactionMode:"act",agentEngine:"openai-sdk"
  },{signal:AbortSignal.timeout(15000)});
  assert.equal(withoutLinks.terminationReason,"no_public_sources");
  assert.equal(withoutLinks.success,false);
  assert.equal(publicModelRequests.length,1);
  assert.equal(publicSearches.length,2);
  assert.equal(visits.length,beforePublic);

  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base);
  const openQueue = () => page.getByRole("button", { name: "Instagram queue", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Instagram queue" });
  const row = (target: string, kind: string) => dialog.locator("article").filter({ hasText: instagram + target })
    .filter({ has: page.getByRole("heading", { name: new RegExp("^" + kind + " ·") }) });
  await openQueue();
  await dialog.getByText("Ask your bot", { exact: false }).waitFor();
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Choose model" }).click();
  await page.selectOption("#composer-model-select", "integration-model");
  await page.locator("#model-choice-modal [data-close-modal]").click();
  await page.locator("#prompt").fill("Research Instagram follower growth for San Jose plumbers. Browse " + instagram +
    "/cedar_plumbing/ and save specific follow, like and comment proposals for approval.");
  await page.locator("#send-button").click();
  await eventually(queue, state => state.proposals?.length === drafts.length, 30_000).catch(async error =>
    assert.fail(error.message + "\n" + (await page.locator("#messages").innerText().catch(() => "")).slice(-2500) + "\n" + visits.join(",")));
  assert.ok(visits.includes("/cedar_plumbing/"));
  assert.ok(modelRequests.some(request => request.input.includes("San Jose plumber. Fixture repair")));
  assert.ok(modelRequests.every(request => !request.tools.includes("click_element") && !request.tools.includes("run_terminal_command")));
  assert.equal(actions.length, 0);

  await openQueue();
  const comment = row("/p/WaterValve/", "Comment");
  const reviewedText = "The shutoff check is useful & easy to follow.";
  await comment.getByRole("textbox").fill(reviewedText);
  await comment.getByRole("button", { name: "Save draft" }).click();
  await comment.getByRole("button", { name: "Approve", exact: true }).click();
  await comment.getByRole("heading", { name: "Comment · Approved" }).waitFor();
  const denied = row("/other_plumber/", "Follow");
  await denied.getByRole("button", { name: "Deny" }).click();
  await denied.getByRole("heading", { name: "Follow · Denied" }).waitFor();
  assert.equal(actions.length, 0);

  await stop();
  const stopAfterReload = await startPilo();
  assert.equal((await post("/api/session/mode", { mode: "guest" })).status, 200);
  await page.reload();
  await openQueue();
  await comment.getByRole("heading", { name: "Comment · Approved" }).waitFor();
  assert.equal(await comment.getByRole("textbox").inputValue(), reviewedText);
  await denied.getByRole("heading", { name: "Follow · Denied" }).waitFor();
  const approval = await queue();
  const savedComment = approval.proposals.find((item: { kind: string }) => item.kind === "comment");
  await comment.getByRole("button", { name: "Run approved action" }).click();
  await comment.getByRole("heading", { name: "Comment · Verified" }).waitFor();
  const retry = await post("/api/instagram/queue/" + savedComment.id + "/run",
    { revision: savedComment.revision, profile: approval.profile, mode: approval.mode });
  assert.equal(retry.status, 409);
  assert.deepEqual(actions, [{ kind: "comment", target: "/p/WaterValve/", comment: reviewedText }]);

  for (const [target, kind, status] of [
    ["/cedar_plumbing/", "Follow", "Verified"],
    ["/p/WaterValve/", "Like", "Verified"],
    ["/p/Transient/", "Like", "Outcome uncertain"]
  ]) {
    const item = row(target, kind);
    await item.getByRole("button", { name: "Approve", exact: true }).click();
    await item.getByRole("button", { name: "Run approved action" }).click();
    await item.getByRole("heading", { name: kind + " · " + status }).waitFor({ timeout: 15_000 });
  }
  const interrupted = row("/p/Interrupted/", "Like");
  await interrupted.getByRole("button", { name: "Approve", exact: true }).click();
  await interrupted.getByRole("button", { name: "Run approved action" }).click();
  await eventually(async () => actions.length, count => count === 5);
  await stopAfterReload("SIGKILL");
  await startPilo();
  assert.equal((await post("/api/session/mode", { mode: "guest" })).status, 200);
  await page.reload();
  await openQueue();
  await interrupted.getByRole("heading", { name: "Like · Outcome uncertain" }).waitFor();
  assert.equal(await interrupted.getByRole("button", { name: "Run approved action" }).count(), 0);
  const extra = row("/p/Extra/", "Like");
  await extra.getByRole("button", { name: "Approve", exact: true }).click();
  await extra.getByRole("button", { name: "Run approved action" }).click();
  await dialog.getByRole("status").filter({ hasText: "24-hour attempt limit" }).waitFor();
  assert.deepEqual(actions.map(action => [action.kind, action.target]), [
    ["comment", "/p/WaterValve/"], ["follow", "/cedar_plumbing/"], ["like", "/p/WaterValve/"], ["like", "/p/Transient/"], ["like", "/p/Interrupted/"]
  ]);

  scheduled = true;
  calls = 0;
  modelRequests.length = 0;
  const response = await post("/api/schedules", {
    botName: "Instagram Follower Growth", model: "integration-model", task: "Research Instagram accounts and save proposals.",
    scheduleType: "once", runAt: new Date(Date.now() + 500).toISOString(),
    grant: { browser: true, outward: true, maxOutwardActions: 3 }
  });
  assert.ok(response.ok, await response.clone().text());
  const { schedule } = await response.json();
  await eventually(() => fetch(base + "/api/schedules").then(res => res.json()), state =>
    state.schedules.find((item: { id: string }) => item.id === schedule.id)?.status === "completed");
  assert.ok(modelRequests.length >= 2);
  assert.ok(modelRequests.every(request => !request.tools.includes("click_element") && request.tools.includes("propose_instagram_action")));
  assert.equal(actions.length, 5);
  assert.equal((await queue()).proposals.length, drafts.length);
});

test("pacing, stale drafts and interrupted attempts fail closed across queue reloads", async t => {
  const directory = await mkdtemp(join(tmpdir(), "pilo-instagram-queue-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "queue.json");
  const queue = new InstagramQueue(file, INSTAGRAM_ORIGIN, 5, 60_000);
  const draft = await queue.propose("default", { kind: "comment", target: INSTAGRAM_ORIGIN + "/p/Valve/?tracking=1",
    reason: "Local repair", comment: "Good details." });
  const duplicate = await queue.propose("default", { kind: "comment", target: INSTAGRAM_ORIGIN + "/reel/Valve/",
    reason: "Duplicate", comment: "Replacement must not stick." });
  assert.equal(duplicate.id, draft.id);
  const approved = await queue.review("default", draft.id, { action: "approve", revision: draft.revision });
  const edited = await queue.review("default", draft.id, { action: "edit", revision: approved.revision, comment: "Specific repair details." });
  assert.equal(edited.status, "pending");
  await assert.rejects(queue.run("default", draft.id, approved.revision, async () => assert.fail("stale approval executed")));
  const ready = await queue.review("default", draft.id, { action: "approve", revision: edited.revision });
  const other = await queue.propose("default", { kind: "like", target: INSTAGRAM_ORIGIN + "/p/Valve/", reason: "Local repair" });
  const approvedOther = await queue.review("default", other.id, { action: "approve", revision: other.revision });
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  const execution = queue.run("default", draft.id, ready.revision, async item => {
    assert.equal(item.comment, "Specific repair details.");
    await held;
    return { status: "uncertain", detail: "Interrupted test action." };
  });
  try {
    await eventually(async () => JSON.parse(await readFile(file, "utf8")), items =>
      items.some((item: { status: string }) => item.status === "running"));
    const reopened = new InstagramQueue(file, INSTAGRAM_ORIGIN, 5, 60_000);
    const uncertain = (await reopened.list("default")).find(item => item.id === draft.id)!;
    assert.equal(uncertain.status, "uncertain");
    await assert.rejects(reopened.run("default", draft.id, uncertain.revision, async () => assert.fail("interrupted action executed again")));
    await assert.rejects(reopened.run("default", other.id, approvedOther.revision, async () => assert.fail("pacing was bypassed")), /pacing/);
    assert.deepEqual(await reopened.list("other-profile"), []);
  } finally {
    finish();
    await execution;
  }
});
