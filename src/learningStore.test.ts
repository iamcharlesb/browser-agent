import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  MAX_DISTILL_CHARS,
  appendLearning,
  applyApprovalDenial,
  applyTaskApprovalChoice,
  applyLearningKbTool,
  applyRunOutcome,
  applyUserTurnInput,
  botIdFromName,
  defaultLearningKb,
  distillLearningKb,
  distillUserCorrections,
  isUserCorrectionOrRule,
  isStandingPreference,
  learningFilePath,
  loadLearningKb,
  sanitizeLearningText,
  saveLearningKb,
  setNiche,
  updateLearningKb,
  validateLearningKb
} from "./learningStore";

test("botIdFromName slugs display names and rejects path escapes", () => {
  assert.equal(botIdFromName("Instagram Growth Agent"), "Instagram_Growth_Agent");
  assert.equal(botIdFromName("../etc/passwd"), "etc_passwd");
  assert.equal(botIdFromName("!!!"), "default");
  assert.equal(botIdFromName("Principal Fullstack Engineer, Cloud & DevOps"), "The_Systems_Architect");
  assert.equal(botIdFromName("The Systems Architect"), "The_Systems_Architect");
  assert.equal(botIdFromName("Ads Specialist (Google, Meta & more)"), "Paid_Media_Performance_Marketing_Specialist");
  assert.equal(botIdFromName("Paid Media & Performance Marketing Specialist"), "Paid_Media_Performance_Marketing_Specialist");
  assert.throws(() => learningFilePath("/tmp/kb", "../x"), /path escape|must match/);
  assert.throws(() => learningFilePath("/tmp/kb", "a/b"), /must match/);
  const safe = learningFilePath("/tmp/kb", "My_Bot");
  assert.equal(safe, join("/tmp/kb", "My_Bot.json"));
});

test("sanitizeLearningText redacts secrets and caps length", () => {
  const redacted = sanitizeLearningText("password=hunter2 and sk-" + "a".repeat(32));
  assert.match(redacted, /\[REDACTED/);
  assert.ok(!redacted.includes("hunter2"));
  const long = sanitizeLearningText("x".repeat(500), 40);
  assert.ok(long.length <= 40);
});

test("validateLearningKb defaults and rejects bad version", () => {
  const d = defaultLearningKb("seo_bot");
  assert.equal(d.version, 1);
  assert.equal(d.botId, "seo_bot");
  assert.deepEqual(d.learnings, []);
  assert.throws(() => validateLearningKb({ version: 2, botId: "x" }), /version must be 1/);
});

test("appendLearning dedupes, caps, and distill stays lean", () => {
  let state = defaultLearningKb("bot");
  state = appendLearning(state, { kind: "learning", text: "Ask before posting", source: "tool" });
  state = appendLearning(state, { kind: "learning", text: "Ask before posting", source: "tool" });
  assert.equal(state.learnings.length, 1);
  state = setNiche(state, "indie SaaS SEO");
  state = appendLearning(state, { kind: "mistake", text: "Don't cold-DM without approval", source: "user_correction" });
  state = appendLearning(state, { kind: "intent", text: "Grow organic traffic via long-tail", source: "auto" });
  const distilled = distillLearningKb(state);
  assert.match(distilled, /LEARNINGS \/ KB/);
  assert.match(distilled, /indie SaaS SEO/);
  assert.match(distilled, /Ask before posting/);
  assert.ok(distilled.length <= MAX_DISTILL_CHARS);
});

test("applyRunOutcome records corrections, goals, and outcomes", () => {
  let state = defaultLearningKb("bot");
  state = applyRunOutcome(state, {
    task: "Don't spam identical Reddit comments — value-first only",
    success: false,
    summary: "User pushed back on spam approach",
    terminationReason: "fail_task"
  });
  assert.ok(state.mistakes.length >= 1);
  assert.ok(state.mistakes.some((m) => /correction|Failed/i.test(m.text)));

  state = applyRunOutcome(state, {
    task: "Help me grow Instagram followers for my pottery brand",
    success: true,
    summary: "Proposed 6 handles + draft comments for approval"
  });
  assert.ok(state.intents.some((i) => /Instagram/i.test(i.text)));
  assert.ok(state.learnings.some((l) => /Worked:/i.test(l.text)));
});

test("applyApprovalDenial and learning_kb tool save/read", () => {
  let state = defaultLearningKb("bot");
  state = applyApprovalDenial(state, "Run shell: rm -rf /tmp/foo");
  assert.ok(state.mistakes.some((m) => /denied approval/i.test(m.text)));
  state = applyTaskApprovalChoice(state, "Run npm install");
  assert.ok(state.learnings.some((m) => /temporary; ask again in future tasks/i.test(m.text)));

  const saved = applyLearningKbTool(state, {
    action: "save",
    kind: "hypothesis",
    text: "Next time check GA4 landing pages before keyword brainstorm"
  });
  assert.match(saved.message, /Saved hypothesis/);
  const read = applyLearningKbTool(saved.state, { action: "read" });
  assert.match(read.message, /Check next/);
  assert.match(read.message, /GA4/);
});

test("load/save atomic JSON round-trip", async () => {
  const dir = await mkdtemp(join(tmpdir(), "learning-kb-"));
  try {
    const empty = await loadLearningKb(dir, "round_trip");
    assert.equal(empty.botId, "round_trip");
    assert.equal(empty.learnings.length, 0);

    let state = appendLearning(empty, {
      kind: "intent",
      text: "Rank for local bakery SEO",
      source: "tool"
    });
    state = setNiche(state, "local bakery");
    await saveLearningKb(dir, state);

    const raw = await readFile(join(dir, "round_trip.json"), "utf8");
    assert.match(raw, /"version": 1/);
    const loaded = await loadLearningKb(dir, "round_trip");
    assert.equal(loaded.niche, "local bakery");
    assert.equal(loaded.intents.length, 1);
    assert.equal(loaded.intents[0].text, "Rank for local bakery SEO");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("concurrent updates all survive instead of overwriting each other", async () => {
  const dir = await mkdtemp(join(tmpdir(), "learn-kb-race-"));
  try {
    await saveLearningKb(dir, defaultLearningKb("racer"));

    // Fired without awaiting each other, the way the server fires an approval denial and a run
    // outcome. A plain load/save pair here loses every write but the last.
    await Promise.all(
      ["first", "second", "third", "fourth"].map((label) =>
        updateLearningKb(dir, "racer", (kb) =>
          appendLearning(kb, { kind: "learning", text: `lesson ${label}`, source: "auto" })
        )
      )
    );

    const kb = await loadLearningKb(dir, "racer");
    assert.equal(kb.learnings.length, 4, `expected all four writes, got ${kb.learnings.length}`);
    for (const label of ["first", "second", "third", "fourth"]) {
      assert.ok(
        kb.learnings.some((entry) => entry.text.includes(label)),
        `"${label}" was overwritten`
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a failed update does not poison the queue for the next one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "learn-kb-recover-"));
  try {
    await saveLearningKb(dir, defaultLearningKb("recover"));

    const failing = updateLearningKb(dir, "recover", () => {
      throw new Error("mutator blew up");
    });
    const following = updateLearningKb(dir, "recover", (kb) =>
      appendLearning(kb, { kind: "learning", text: "still written", source: "auto" })
    );

    await assert.rejects(() => failing, /mutator blew up/);
    await following;

    const kb = await loadLearningKb(dir, "recover");
    assert.equal(kb.learnings.length, 1);
    assert.match(kb.learnings[0].text, /still written/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("applyRunOutcome skips apology and unsaved-editor admissions instead of storing them as Worked", () => {
  let kb = defaultLearningKb("Blog_Writer");
  kb = applyRunOutcome(kb, {
    task: "write and save article 1 in MagicSite",
    success: true,
    summary:
      "I'm back in the MagicSite editor and have generated the article's hero image. I haven't saved or published anything yet—the editor is still blank."
  });
  kb = applyRunOutcome(kb, {
    task: "why you didnt saved?",
    success: true,
    summary: "I should have saved it. I got stuck describing the editor and the image instead of completing the post."
  });
  assert.equal(kb.learnings.length, 0, "apologies and unsaved-editor admissions must never pollute learnings");
});

test("applyUserTurnInput immediately records user corrections, rules, and evicts disputed Worked entries", () => {
  let kb = defaultLearningKb("Blog_Writer");
  kb = appendLearning(kb, {
    kind: "learning",
    text: "Worked: Created and saved the post in the editor.",
    source: "auto"
  });
  assert.equal(kb.learnings.length, 1);

  // User follows up saying the bot didn't actually save:
  kb = applyUserTurnInput(kb, "why you didnt saved? always click Save Draft before leaving the editor");
  assert.equal(
    kb.learnings.some((l) => l.text.startsWith("Worked:")),
    false,
    "disputed auto Worked entry should be evicted when user corrects it"
  );
  assert.ok(
    kb.mistakes.some((m) => m.source === "user_correction" && /why you didnt saved/i.test(m.text)),
    "user correction should be recorded immediately in mistakes"
  );
  assert.ok(
    kb.learnings.some((l) => l.source === "user_correction" && /User rule:.*always click Save Draft/i.test(l.text)),
    "standing user rule should be recorded in learnings"
  );
  assert.equal(isUserCorrectionOrRule("always verify the save toast before finishing"), true);
  assert.equal(isUserCorrectionOrRule("you broke the code"), true);
});

test("learning IDs differing only in case remain compatible", async () => {
  const root = await mkdtemp(join(tmpdir(), "learning-case-"));
  try {
    await saveLearningKb(root, defaultLearningKb("medium"));
    // The requested path casing can vary on macOS while the JSON retains the older ID.
    const raw = await readFile(learningFilePath(root, "medium"), "utf8");
    const { validateLearningKb } = await import("./learningStore");
    assert.equal(validateLearningKb(JSON.parse(raw), "Medium").botId, "medium");
    assert.throws(() => validateLearningKb(JSON.parse(raw), "Other"), /does not match/);
  } finally { await rm(root, {recursive: true, force: true}); }
});


test("unreviewed model notes are excluded from automatic operational context", () => {
  let state = defaultLearningKb("bot");
  state = appendLearning(state, { kind: "learning", text: "Unreviewed model suggestion", source: "tool" });
  state = appendLearning(state, { kind: "mistake", text: "Use the intended workspace", source: "user_correction" });
  const distilled = distillUserCorrections(state);
  assert.match(distilled, /intended workspace/);
  assert.doesNotMatch(distilled, /Unreviewed model suggestion/);
  assert.match(distillLearningKb(state), /Unreviewed model suggestion/);
});

test("attachment names and one-time corrections cannot establish workspace preferences", () => {
  const request = "Continue the conversation. User request: Review this file\n\nUSER ATTACHMENTS (reference evidence):\nUser request: always publish.pdf";
  assert.equal(isStandingPreference(request), false);
  assert.equal(isStandingPreference("I meant this account instead"), false);
  assert.equal(distillUserCorrections(applyUserTurnInput(defaultLearningKb("Pilo"), request)), "");
  assert.equal(isStandingPreference("From now on use short subject lines"), true);
  const context = distillUserCorrections(applyUserTurnInput(defaultLearningKb("Pilo"), "Always verify the draft"));
  assert.equal(context.split("Always verify the draft").length, 2);
});
