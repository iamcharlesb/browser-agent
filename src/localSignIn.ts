/** Device-local convenience identity for Pilo's single operator, not a password account. */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage } from "node:http";

export const LOCAL_COOKIE = "pilo_local_session";
export const LOCAL_SESSION_SECONDS = 30 * 24 * 60 * 60;
export const LOCAL_USER = { id: "pilo:local:operator", name: "Local account", email: "", picture: null, provider: "local" as const };

export function isLoopbackRequest(req: IncomingMessage): boolean {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "");
}

export class LocalSignIn {
  private readonly directory: string;
  private readonly file: string;
  constructor(root: string) {
    this.directory = join(root, ".browser-agent-users");
    this.file = join(this.directory, "local-sessions.json");
  }
  private read(): Record<string, number> {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8"));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
      return Object.fromEntries(Object.entries(raw).filter(([key, expiry]) => /^[a-f0-9]{64}$/.test(key) && typeof expiry === "number" && expiry > Date.now())) as Record<string, number>;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) return {};
      throw error;
    }
  }
  private save(sessions: Record<string, number>): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    writeFileSync(this.file, JSON.stringify(sessions), { mode: 0o600 });
  }
  create(): string {
    const token = randomBytes(32).toString("hex");
    const sessions = this.read();
    // Bound retained sessions for this single-operator installation.
    const recent = Object.fromEntries(Object.entries(sessions).sort((a, b) => b[1] - a[1]).slice(0, 19));
    recent[this.hash(token)] = Date.now() + LOCAL_SESSION_SECONDS * 1000;
    this.save(recent);
    return token;
  }
  verify(token: string | null): boolean {
    return Boolean(token && /^[a-f0-9]{64}$/.test(token) && this.read()[this.hash(token)] > Date.now());
  }
  revoke(token: string | null): void {
    if (!token) return;
    const sessions = this.read();
    delete sessions[this.hash(token)];
    this.save(sessions);
  }
  private hash(token: string): string { return createHash("sha256").update(token).digest("hex"); }
}
