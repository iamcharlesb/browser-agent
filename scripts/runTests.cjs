/** Discover all compiled unit tests and the shipped desktop/UI suites. */
const { readdirSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");
const root = resolve(__dirname, "..");
function discover(directory, suffix) {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? discover(file, suffix) : entry.name.endsWith(suffix) ? [file] : [];
  });
}
const files = [...discover(".test-dist", ".test.js"), ...discover("electron", ".test.cjs"), ...discover("test", ".test.cjs")].sort();
const concurrency = process.env.BROWSER_AGENT_TEST_CONCURRENCY;
if (concurrency && !/^(?:[1-9]|[1-5][0-9]|6[0-4])$/.test(concurrency)) {
  throw new Error("BROWSER_AGENT_TEST_CONCURRENCY must be between 1 and 64.");
}
const options = concurrency ? ["--test-concurrency=" + concurrency] : [];
const env = { ...process.env };
if (!env.BROWSER_AGENT_ENV_FILE) {
  env.BROWSER_AGENT_ENV_FILE = join(root, ".test-dist", "isolated.env");
}
const result = spawnSync(process.execPath, ["--test", ...options, ...files], { cwd: root, stdio: "inherit", env });
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
