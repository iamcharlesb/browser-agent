import assert from "node:assert/strict";
import { chromium } from "playwright";
import { describe, it } from "node:test";
import {
  artifactContentType,
  browserViewportSize,
  artifactUrlFor,
  isImageArtifactUrl,
  isRunInProgressMessage,
  resolveLoginDuringRun
} from "./apiContract";
import {
  browserSessionConfig,
  normalizeBrowserKey,
  googleSignInRejected,
  accessDeniedRecoveryHint,
  DEFAULT_CHROME_PROFILE_DIR,
  DEFAULT_EMBEDDED_PROFILE_LABEL,
  DEFAULT_PROFILE_DIR,
  pageAccessDenied,
  titleRequiresHumanVerification,
  detectVerificationChallenge
} from "./browserController";

describe("saved Chrome session", () => {
  it("desktop guest login never opens a separate Chrome for Testing window", () => {
    const previous = process.env.OPEN_BOTS_EMBEDDED;
    process.env.OPEN_BOTS_EMBEDDED = "1";
    try {
      const config = browserSessionConfig("guest", { headless: false });
      assert.equal(config.headless, true);
      assert.equal(config.guestMode, true);
      assert.equal(browserSessionConfig("embedded").embeddedMode, true);
    } finally {
      if (previous === undefined) delete process.env.OPEN_BOTS_EMBEDDED;
      else process.env.OPEN_BOTS_EMBEDDED = previous;
    }
  });

  it("keeps attended login and task execution in visible Chrome with its own profile", () => {
    const config = browserSessionConfig("persistent", { headless: true });
    assert.equal(config.channel, "chrome");
    assert.equal(config.headless, false);
    assert.equal(config.userDataDir, DEFAULT_CHROME_PROFILE_DIR);
    assert.notEqual(config.userDataDir, DEFAULT_PROFILE_DIR);
    assert.equal(config.userAgent, undefined);
    assert.equal(config.guestMode, false);
  });
  it("configures in-app embedded mode over Electron CDP", () => {
    const config = browserSessionConfig("embedded");
    assert.equal(config.embeddedMode, true);
    assert.equal(config.userDataDir, DEFAULT_EMBEDDED_PROFILE_LABEL);
    assert.match(config.cdpEndpoint || "", /9333/);
    assert.equal(config.headless, false);
  });
  it("keeps guest sessions ephemeral and unattended defaults headless", () => {
    const guest = browserSessionConfig("guest");
    assert.equal(guest.guestMode, true);
    assert.equal(guest.channel, undefined);
    assert.equal(browserSessionConfig("guest", { headless: false }).headless, false);
    const unattended = browserSessionConfig("persistent", { unattended: true });
    assert.equal(unattended.headless, true);
    assert.equal(unattended.channel, undefined);
    const unattendedEmbedded = browserSessionConfig("embedded", { unattended: true });
    assert.equal(unattendedEmbedded.embeddedMode, undefined);
    assert.equal(unattendedEmbedded.headless, true);
  });
  it("recognizes denial pages without mistaking real challenges or articles for them", () => {
    assert.equal(pageAccessDenied("Attention Required! | Cloudflare", "Sorry, you have been blocked\nYou are unable to access medium.com"), true);
    assert.equal(pageAccessDenied("403 Forbidden", "Request refused"), true);
    assert.equal(pageAccessDenied("Attention Required! | Cloudflare", "[Meta: " + "Site description ".repeat(30) + "]\nPlease enable cookies.\nSorry, you have been blocked\nYou are unable to access medium.com"), true);
    assert.equal(pageAccessDenied("Just a moment...", "Verify you are human"), false);
    assert.equal(pageAccessDenied("How security works", "This article discusses why some requests receive access denied errors."), false);
  });
});

describe("apiContract artifacts", () => {
  it("maps image extensions to inline image MIME types", () => {
    assert.deepEqual(artifactContentType("shot.png"), { contentType: "image/png", inline: true });
    assert.deepEqual(artifactContentType("shot.JPG"), { contentType: "image/jpeg", inline: true });
    assert.deepEqual(artifactContentType("doc.pdf"), { contentType: "application/pdf", inline: true });
    assert.deepEqual(artifactContentType("bin.dat"), {
      contentType: "application/octet-stream",
      inline: false
    });
  });

  it("builds encoded artifact URLs and detects image URLs", () => {
    assert.equal(artifactUrlFor("image-1.png"), "/api/artifacts/image-1.png");
    assert.ok(isImageArtifactUrl("/api/artifacts/image-1.png"));
    assert.ok(!isImageArtifactUrl("/api/artifacts/notes.md"));
  });
});

describe("apiContract run/login busy handling", () => {
  it("reuses an active browser during a run instead of conflicting", () => {
    assert.equal(
      resolveLoginDuringRun({ runIsActive: true, hasActiveSession: true }),
      "reuse"
    );
    assert.equal(
      resolveLoginDuringRun({ runIsActive: true, hasActiveSession: true, modeChanged: true }),
      "busy"
    );
    assert.equal(
      resolveLoginDuringRun({ runIsActive: true, hasActiveSession: false }),
      "busy"
    );
    assert.equal(
      resolveLoginDuringRun({ runIsActive: false, hasActiveSession: false }),
      "open"
    );
  });

  it("detects both concurrent-run error phrasings", () => {
    assert.ok(isRunInProgressMessage("A task run is in progress. Wait for it to finish or stop it first."));
    assert.ok(isRunInProgressMessage("A run is already in progress. Wait for it to finish or stop it first."));
    assert.ok(!isRunInProgressMessage("No browser session is currently open."));
  });
});

describe("human verification title heuristics", () => {
  it("flags Reddit/Instagram-style captcha titles", () => {
    assert.ok(titleRequiresHumanVerification("Reddit - Prove your humanity"));
    assert.ok(titleRequiresHumanVerification("Just a moment..."));
    assert.ok(titleRequiresHumanVerification("Select all images with crosswalks"));
    assert.ok(!titleRequiresHumanVerification("Instagram"));
  });
});

// Google rejects some automation/embedded browsers before a challenge can be solved.
describe("Google browser sign-in rejection", () => {
  it("recognizes the rejected URL and security message on the actual accounts host", () => {
    assert.equal(googleSignInRejected("https://accounts.google.com/v3/signin/rejected?app_domain=https%3A%2F%2Fmedium.com"), true);
    assert.equal(googleSignInRejected("https://accounts.google.com/signin", "Couldn’t sign you in", "This browser or app may not be secure."), true);
    assert.equal(googleSignInRejected("https://accounts.google.com/o/oauth2/auth?error=disallowed_useragent"), true);
    assert.equal(googleSignInRejected("https://accounts.google.com/v3/signin/challenge/pwd", "Sign in", "Verify it’s you"), false);
    assert.equal(googleSignInRejected("https://example.com/article", "Couldn’t sign you in", "This browser or app may not be secure."), false);
    assert.equal(googleSignInRejected("https://accounts.google.com.evil.example/v3/signin/rejected"), false);
    assert.equal(googleSignInRejected("invalid"), false);
  });
  it("gives recovery guidance without claiming that connecting Chrome guarantees sign-in", () => {
    const url = "https://accounts.google.com/v3/signin/rejected";
    assert.match(accessDeniedRecoveryHint("embedded", url), /not a CAPTCHA/);
    assert.match(accessDeniedRecoveryHint("cdp", url), /already active/);
    assert.match(accessDeniedRecoveryHint("persistent", url), /email sign-in/);
  });
});


describe("live browser viewport sizing", () => {
  it("matches tall, wide, and fractional pane sizes within supported limits", () => {
    assert.deepEqual(browserViewportSize(940.4, 1320.7), { width: 940, height: 1321 });
    assert.deepEqual(browserViewportSize(1600, 950), { width: 1600, height: 950 });
    assert.deepEqual(browserViewportSize(20, 10), { width: 320, height: 240 });
    assert.deepEqual(browserViewportSize(99999, 99999), { width: 4096, height: 4096 });
  });
  it("rejects invalid dimensions before reaching the browser process", () => {
    for (const size of [[0, 800], [1000, -1], [NaN, 300], [500, Infinity]]) {
      assert.throws(() => browserViewportSize(size[0], size[1]));
    }
  });
});


describe("browser keyboard aliases", () => {
  it("accepts model key spellings without changing literal character case", () => {
    assert.equal(normalizeBrowserKey("END"), "End");
    assert.equal(normalizeBrowserKey("CTRL+SHIFT+END"), "Control+Shift+End");
    assert.equal(normalizeBrowserKey("Command+a"), "Meta+a");
    assert.equal(normalizeBrowserKey("A"), "A");
  });
});


describe("active verification detection", () => {
  it("ignores background widgets on usable profiles and keeps real challenges", async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.route("**/*", route => route.fulfill({ body: "" }));
      const check = async (html: string, expected: boolean) => {
        await page.setContent(html);
        assert.equal(await page.evaluate(detectVerificationChallenge), expected, html);
      };
      const frame = '<iframe title="recaptcha" style="width:300px;height:100px"></iframe>';
      await check('<h1>Stunning_Progress_19</h1><p>Profile settings</p>' +
        '<div style="visibility:hidden">' + frame + '</div>', false);
      await check('<div style="opacity:0">' + frame + '</div>', false);
      await check('<div style="position:absolute;left:-9999px">' + frame + '</div>', false);
      await check('<div class="grecaptcha-badge">' + frame + '</div>', false);
      await check('<div class="g-recaptcha" data-size="invisible" style="width:300px;height:100px"></div>', false);
      await check('<div style="display:none">' + frame + '</div>' + frame, true);
      await check(frame, true);
      await check('<h1>Verify you are human</h1>', true);
      await check('<main>Article about how to verify you are human. ' + 'Discussion. '.repeat(150) + '</main>', false);
      await check('<main>' + 'Discussion. '.repeat(150) + '</main><div role="dialog">Verify you are human</div>', true);
      await check('<div style="visibility:hidden"><input type="password"></div>', false);
      await check('<input type="password">', true);
      await check('<input autocomplete="one-time-code">', true);
    } finally {
      await browser.close();
    }
  });
});
