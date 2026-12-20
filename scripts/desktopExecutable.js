/** Build a named macOS shell from the installed Electron runtime. No app data is moved. */
const { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { execFileSync } = require("node:child_process");

function desktopExecutable() {
  const electron = require("electron");
  if (process.platform !== "darwin") return electron;
  const root = join(__dirname, "..");
  const generated = join(root, ".desktop");
  const bundle = join(generated, "Pilo.app");
  const stampFile = join(generated, "runtime.json");
  const stamp = JSON.stringify({ version: require("electron/package.json").version, branding: 7, source: electron });
  const executable = join(bundle, "Contents/MacOS/Electron");
  const bundledApp = join(bundle, "Contents/Resources/app");
  const bootstrap = join(bundledApp, "bootstrap.cjs");
  const dockSource = `
const root = ${JSON.stringify(root)};
const node = ${JSON.stringify(process.execPath)};
const { join, dirname, delimiter } = require("node:path");
process.chdir(root);
process.env.PATH = dirname(node) + delimiter + (process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin");
function start() {
  const env = process.env;
  if (!env.BROWSER_AGENT_SERVER_ENTRY && env.BROWSER_AGENT_ATTACH_EXISTING !== "1") {
    const build = require("node:child_process").spawnSync(node, [join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json", "--noEmitOnError"], { cwd: root, encoding: "utf8" });
    if (build.status !== 0) {
      require("electron").dialog.showErrorBox("Pilo could not build", build.stderr || build.stdout || "Run npm run build in the Pilo checkout.");
      require("electron").app.quit();
      return;
    }
    env.BROWSER_AGENT_SERVER_ENTRY = "dist/server.js";
    env.BROWSER_AGENT_LIVE_RELOAD ??= "1";
  }
  env.BROWSER_AGENT_UI_PORT ??= "8766";
  env.BROWSER_AGENT_LEARN_MODE ??= "0";
  require(join(root, "electron/main.js"));
}
start();
`;
  const signBundle = () => execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "pipe" });
  if (existsSync(stampFile) && readFileSync(stampFile, "utf8") === stamp && existsSync(executable)) {
    // Update the pinned bundle in place so its Dock entry keeps the same target.
    if (!existsSync(bootstrap) || readFileSync(bootstrap, "utf8") !== dockSource) {
      writeFileSync(bootstrap, dockSource);
      signBundle();
    }
    return executable;
  }
  mkdirSync(generated, { recursive: true });
  // Only replace a bundle created by this launcher.
  if (existsSync(bundle)) {
    if (!existsSync(stampFile)) throw new Error("The generated Pilo.app folder already exists without a runtime marker. Rename it before launching.");
    rmSync(bundle, { recursive: true });
  }
  writeFileSync(stampFile, "building", { mode: 0o600 });
  cpSync(dirname(dirname(dirname(electron))), bundle, { recursive: true, verbatimSymlinks: true });
  const plist = join(bundle, "Contents/Info.plist");
  for (const [key, value] of [["CFBundleName", "Pilo"], ["CFBundleDisplayName", "Pilo"], ["CFBundleIdentifier", "com.pilo.desktop"], ["CFBundleIconFile", "Pilo.icns"]]) {
    try { execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${value}`, plist], { stdio: "pipe" }); }
    catch { execFileSync("/usr/libexec/PlistBuddy", ["-c", `Add :${key} string ${value}`, plist], { stdio: "pipe" }); }
  }
  require("./macIcon.cjs").createMacIcon(join(root, "static/pilo-dock-icon-v4.png"), join(bundle, "Contents/Resources/Pilo.icns"));
  // A Dock pin must also launch this bundle without command-line arguments.
  mkdirSync(bundledApp, { recursive: true });
  writeFileSync(join(bundledApp, "package.json"), JSON.stringify({ name: "pilo", productName: "Pilo", version: require("../package.json").version, main: "bootstrap.cjs" }));
  writeFileSync(bootstrap, dockSource);
  // The plist update changes the vendor signature; re-sign this local development shell.
  signBundle();
  writeFileSync(stampFile, stamp, { mode: 0o600 });
  return executable;
}
module.exports = { desktopExecutable };
