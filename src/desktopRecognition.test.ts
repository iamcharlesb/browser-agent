import test from "node:test";
import assert from "node:assert/strict";
import { browserWorkRequested, requiresInitialBrowserState } from "./promptLoop";

for (const phrase of [
  "use the in browser", "Use the in-app browser", "check your inbrowser",
  "inspect the embedded browser", "open the built-in browser",
  "use Pilo's internal browser", "read the current tab"
]) test(`desktop recognition: ${phrase}`, () => {
  assert.equal(browserWorkRequested(phrase), true);
  assert.equal(requiresInitialBrowserState(phrase, "about:blank"), true);
});

for (const phrase of ["Explain how browsers work", "Write a short greeting", "Don't use the in-app browser"]) {
  test(`desktop recognition avoids unsolicited browsing: ${phrase}`, () => {
    assert.equal(browserWorkRequested(phrase), false);
  });
}

test("desktop browser references in chat-only mode do not grant browser access", () => {
  assert.equal(browserWorkRequested("use the in-app browser", "about:blank", "chat"), false);
  assert.equal(requiresInitialBrowserState("use the in-app browser", "about:blank", "chat"), false);
});

test("a browser offer can be accepted without granting unrelated follow-up turns", () => {
  assert.equal(browserWorkRequested("yes", "about:blank", "turbo", false, true), true);
  assert.equal(browserWorkRequested("yes", "about:blank"), false);
  assert.equal(browserWorkRequested("Write a short greeting", "https://example.test", "turbo", true), false);
});
