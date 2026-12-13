import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import { isLoopbackRequest, LocalSignIn, LOCAL_USER } from "./localSignIn";
import { getUserByGoogleSub, saveUserBotsAndSettings, upsertGoogleUser } from "./userStore";

test("local sessions survive restart, reject forged/expired tokens and revoke on logout", () => {
  const root = mkdtempSync(join(tmpdir(), "pilo-local-auth-"));
  try {
    const auth = new LocalSignIn(root);
    assert.equal(auth.verify(null), false);
    assert.equal(auth.verify("forged"), false);
    const token = auth.create();
    const file = join(root, ".browser-agent-users/local-sessions.json");
    assert.equal(new LocalSignIn(root).verify(token), true);
    assert.equal(readFileSync(file, "utf8").includes(token), false);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    auth.revoke(token);
    assert.equal(auth.verify(token), false);
    const expired = auth.create();
    const sessions = JSON.parse(readFileSync(file, "utf8"));
    for (const key of Object.keys(sessions)) sessions[key] = Date.now() - 1;
    writeFileSync(file, JSON.stringify(sessions));
    assert.equal(auth.verify(expired), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("local sign-in accepts only loopback peers, not forwarded headers", () => {
  for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1", "10.0.0.2", undefined]) {
    const req = { socket: { remoteAddress: address }, headers: { "x-forwarded-for": "127.0.0.1" } } as unknown as IncomingMessage;
    assert.equal(isLoopbackRequest(req), Boolean(address && address !== "10.0.0.2"));
  }
});

test("local account stays on disk even when MongoDB is configured", async () => {
  const root = mkdtempSync(join(tmpdir(), "pilo-local-data-"));
  const previous = process.env.MONGODB_URI;
  process.env.MONGODB_URI = "mongodb://127.0.0.1:1/local-test";
  try {
    const profile = { googleSub: LOCAL_USER.id, email: "", name: LOCAL_USER.name, picture: null };
    assert.equal((await upsertGoogleUser(root, profile, true)).backend, "local");
    await saveUserBotsAndSettings(root, LOCAL_USER.id, { bots: [{ id: "my-bot", name: "My bot" }], settings: { theme: "dark" } }, profile, true);
    const result = await getUserByGoogleSub(root, LOCAL_USER.id, profile, true);
    assert.equal(result.backend, "local");
    assert.equal(result.user?.bots[0].name, "My bot");
    assert.equal(result.user?.settings.theme, "dark");
  } finally {
    if (previous === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = previous;
    rmSync(root, { recursive: true, force: true });
  }
});
