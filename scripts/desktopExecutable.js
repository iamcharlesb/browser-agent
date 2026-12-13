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
  if (existsSync(stampFile) && readFileSync(stampFile, "utf8") === stamp && existsSync(join(bundle, "Contents/MacOS/Electron"))) return join(bundle, "Contents/MacOS/Electron");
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
  const bundledApp = join(bundle, "Contents/Resources/app");
  mkdirSync(bundledApp, { recursive: true });
  writeFileSync(join(bundledApp, "package.json"), JSON.stringify({ name: "pilo", productName: "Pilo", version: require("../package.json").version, main: "bootstrap.cjs" }));
  writeFileSync(join(bundledApp, "bootstrap.cjs"), `
const root = ${JSON.stringify(root)};
process.chdir(root);
process.env.PATH = ${JSON.stringify(dirname(process.execPath))} + require("node:path").delimiter + (process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin");
const needsBuild = !require("node:fs").existsSync(require("node:path").join(root, "build/server.js"));
const build = needsBuild ? require("node:child_process").spawnSync(${JSON.stringify(process.execPath)}, [require("node:path").join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json", "--outDir", "build"], { cwd: root, encoding: "utf8" }) : { status: 0 };
if (build.status !== 0) {
  require("electron").dialog.showErrorBox("Pilo could not build", "Open the project and run npm run build:production to inspect the build errors.");
  require("electron").app.quit();
} else {
  process.env.BROWSER_AGENT_SERVER_ENTRY = "build/server.js";
  process.env.BROWSER_AGENT_LEARN_MODE ??= "1";
  require(require("node:path").join(root, "electron/main.js"));
}
`);
  // The plist update changes the vendor signature; re-sign this local development shell.
  execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "pipe" });
  writeFileSync(stampFile, stamp, { mode: 0o600 });
  return join(bundle, "Contents/MacOS/Electron");
}
module.exports = { desktopExecutable };
