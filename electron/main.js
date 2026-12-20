/**
 * Pilo desktop shell — starts the local agent server and shows it in Electron.
 * Default browsing surface: docked WebContentsView (in-app), driven via Electron CDP.
 * Optional escape hatch: external Connected Chrome on port 9222 (handled by the agent server).
 */
const { app, BrowserWindow, WebContentsView, session, shell, Menu, ipcMain, nativeImage, desktopCapturer, clipboard, Tray } = require("electron");
const { spawn } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { BrowserWorkspace, startBrowserBroker } = require("./browserWorkspace");
const { getExternalGoogleSignInAppUrl, buildDesktopGoogleSignInUrl } = require("./googleSignIn");

const { createDesktopLifecycle } = require("./desktopLifecycle");

const PROJECT_ROOT = path.join(__dirname, "..");
// Product naming must not move the existing browser sessions or desktop state.
const existingUserDataPath = app.getPath("userData");
const desktopProfileDir = process.env.BROWSER_AGENT_DESKTOP_PROFILE_DIR?.trim();
const userDataPath = desktopProfileDir ? path.resolve(desktopProfileDir) : existingUserDataPath;
if (desktopProfileDir) mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
app.setName("Pilo");
app.setPath("userData", userDataPath);
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
// Defaults to the dev output (dist/). `yarn desktop:built` points this at build/ so the desktop
// shell can run the production copy instead.
const SERVER_ENTRY = path.resolve(
  PROJECT_ROOT,
  process.env.BROWSER_AGENT_SERVER_ENTRY || path.join("dist", "server.js")
);

/** Dedicated Electron CDP port — not 9222, to avoid colliding with Connected Chrome. */
const ELECTRON_CDP_PORT = Number(process.env.OPEN_BOTS_ELECTRON_CDP_PORT) || 9333;

// Must be set before app ready so Playwright can connectOverCDP to this process.
if (ownsInstance) app.commandLine.appendSwitch("remote-debugging-port", String(ELECTRON_CDP_PORT));

let mainWindow = null;
let popoutWindow = null;
let browserWorkspace = null;
let browserBroker = null;
let serverProcess = null;
let compilerProcess = null;
let serverPort = null;
let tray = null;
let startInBackground = process.argv.includes("--background");
const lifecycle = createDesktopLifecycle({ app, getMainWindow: () => mainWindow,
  getPopoutWindow: () => popoutWindow, createWindow: () => { if (serverPort) createWindow(serverPort); } });
const downloadHookedSessions = new WeakSet();
const allowedDownloadPaths = new Set();

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close((err) => (err ? reject(err) : resolve(port)));
    });
    probe.on("error", reject);
  });
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => {
      probe.close(() => resolve(true));
    });
  });
}

/** Prefer a stable UI port so Google OAuth Authorized JavaScript origins stay valid. */
async function resolveServerPort(attachExisting) {
  // Dev (live reload / attach to `yarn dev`) → 8765; production desktop:built → 8766.
  const liveReload = process.env.BROWSER_AGENT_LIVE_RELOAD === "1";
  const preferred =
    Number(process.env.BROWSER_AGENT_UI_PORT) ||
    (attachExisting || liveReload ? 8765 : 8766);
  if (attachExisting) return preferred;
  if (await isPortFree(preferred)) return preferred;
  const fallback = await findFreePort();
  console.warn(
    `[desktop] Port ${preferred} is busy; using http://127.0.0.1:${fallback}. ` +
      `Add that origin to Google Cloud → Credentials → Authorized JavaScript origins, or free port ${preferred}.`
  );
  return fallback;
}

function waitForServer(port, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get({ host: "127.0.0.1", port, path: "/", timeout: 1500 }, (res) => {
        res.resume();
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error("Pilo server did not become ready in time."));
          return;
        }
        setTimeout(tryOnce, 250);
      });
      req.on("timeout", () => {
        req.destroy();
      });
    };
    tryOnce();
  });
}

function startServer(port) {
  // `BROWSER_AGENT_LIVE_RELOAD=1` (desktop:dev) uses Node --watch so dist/ rebuilds restart the server.
  const liveReload = process.env.BROWSER_AGENT_LIVE_RELOAD === "1";
  const nodeArgs = liveReload ? ["--watch", SERVER_ENTRY] : [SERVER_ENTRY];
  serverProcess = spawn(process.execPath, nodeArgs, {
    cwd: PROJECT_ROOT,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      BROWSER_AGENT_UI_PORT: String(port),
      BROWSER_AGENT_UI_HOST: "127.0.0.1",
      BROWSER_AGENT_NO_OPEN: "1",
      BROWSER_AGENT_LIVE_RELOAD: liveReload ? "1" : "0",
      // Desktop defaults to the in-app / embedded browser (Electron CDP), not the user's Chrome.
      OPEN_BOTS_EMBEDDED: "1",
      OPEN_BOTS_BROWSER_BROKER_URL: browserBroker?.url || "",
      OPEN_BOTS_BROWSER_BROKER_TOKEN: browserBroker?.token || "",
      OPEN_BOTS_ELECTRON_CDP_PORT: String(ELECTRON_CDP_PORT),
      OPEN_BOTS_ELECTRON_CDP_ENDPOINT: `http://127.0.0.1:${ELECTRON_CDP_PORT}`,
      OPEN_BOTS_UI_ORIGIN: `http://127.0.0.1:${port}`,
      BROWSER_AGENT_EMBEDDED_CDP_ENDPOINT: `http://127.0.0.1:${ELECTRON_CDP_PORT}`,
      // Production desktop (`desktop:built`) defaults learn mode on. Dev desktop leaves it
      // off unless set (see scripts/desktopDev.js). Override with BROWSER_AGENT_LEARN_MODE.
      BROWSER_AGENT_LEARN_MODE: process.env.BROWSER_AGENT_LEARN_MODE ?? "1"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  serverProcess.stdout.on("data", (chunk) => {
    process.stdout.write(`[server] ${chunk}`);
  });
  serverProcess.stderr.on("data", (chunk) => {
    process.stderr.write(`[server] ${chunk}`);
  });
  serverProcess.on("exit", (code, signal) => {
    if (!app.isQuitting) {
      console.error(`[server] exited unexpectedly (code=${code}, signal=${signal})`);
    }
    serverProcess = null;
  });
}

function startCompiler() {
  compilerProcess = spawn(process.execPath, [
    require.resolve("typescript/bin/tsc"), "-p", "tsconfig.json",
    "--watch", "--noEmitOnError", "--preserveWatchOutput"
  ], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "inherit"
  });
  compilerProcess.on("error", error => console.error("[dev] TypeScript watcher failed:", error.message));
  compilerProcess.on("exit", (code, signal) => {
    compilerProcess = null;
    if (!app.isQuitting) console.error(`[dev] TypeScript watcher stopped (code=${code}, signal=${signal}).`);
  });
}

function stopServer() {
  if (!serverProcess) return;
  const child = serverProcess;
  serverProcess = null;
  try {
    child.kill("SIGTERM");
  } catch (_) {
    /* ignore */
  }
}

function attachDownloadEvents(ses) {
  if (!ses || downloadHookedSessions.has(ses)) return;
  downloadHookedSessions.add(ses);
  ses.on("will-download", (_event, item) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const filename = item.getFilename() || "download";
    const send = (state) => {
      const savePath = item.getSavePath() || "";
      if (savePath) allowedDownloadPaths.add(savePath);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("workspace:browser-download", {
          id,
          filename,
          state,
          receivedBytes: item.getReceivedBytes(),
          totalBytes: item.getTotalBytes(),
          savePath
        });
      }
    };
    send("progressing");
    item.on("updated", (_ev, state) => send(state));
    item.once("done", (_ev, state) => send(state));
  });
}

function resolveProfileSession(profileId) {
  const partition = !profileId || profileId === "default"
    ? "persist:open-bots"
    : `persist:pilo-profile-${profileId}`;
  const ses = session.fromPartition(partition);
  attachDownloadEvents(ses);
  return ses;
}

function showBrowserContextMenu(tab, params) {
  const wc = tab?.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const nav = wc.navigationHistory;
  const template = [
    { label: "Back", enabled: Boolean(nav?.canGoBack?.()), click: () => nav?.goBack?.() },
    { label: "Forward", enabled: Boolean(nav?.canGoForward?.()), click: () => nav?.goForward?.() },
    wc.isLoading()
      ? { label: "Stop", click: () => wc.stop() }
      : { label: "Reload", click: () => wc.reload() },
    { type: "separator" }
  ];
  if (params?.linkURL) {
    template.push(
      { label: "Open Link in New Tab", click: () => { try { browserWorkspace?.newTab(params.linkURL); } catch {} } },
      { label: "Copy Link Address", click: () => clipboard.writeText(params.linkURL) },
      { type: "separator" }
    );
  }
  if (params?.selectionText) {
    template.push({ label: "Copy", click: () => wc.copy() });
  }
  if (params?.isEditable) {
    template.push(
      { label: "Cut", click: () => wc.cut() },
      { label: "Copy", click: () => wc.copy() },
      { label: "Paste", click: () => wc.paste() },
      { label: "Select All", click: () => wc.selectAll() }
    );
  }
  if (params?.selectionText || params?.isEditable) template.push({ type: "separator" });
  template.push(
    { label: "Copy Page URL", click: () => clipboard.writeText(wc.getURL() || "") },
    { label: "Inspect Element", click: () => wc.inspectElement(params?.x || 0, params?.y || 0) }
  );
  const win = popoutWindow && !popoutWindow.isDestroyed() ? popoutWindow : mainWindow;
  Menu.buildFromTemplate(template).popup({ window: win || undefined });
}

function togglePopoutBrowser(enable) {
  if (!browserWorkspace) return;
  if (enable) {
    if (popoutWindow && !popoutWindow.isDestroyed()) {
      popoutWindow.focus();
      return;
    }
    popoutWindow = new BrowserWindow({
      width: 1200,
      height: 820,
      minWidth: 640,
      minHeight: 480,
      title: "Pilo Browser",
      icon: path.join(PROJECT_ROOT, "static", "pilo-icon.png"),
      backgroundColor: "#ffffff"
    });
    const syncPopoutBounds = () => {
      if (!popoutWindow || popoutWindow.isDestroyed() || !browserWorkspace?.poppedOut) return;
      const [width, height] = popoutWindow.getContentSize();
      browserWorkspace.visible = true;
      browserWorkspace.setBounds({ x: 0, y: 0, width, height });
    };
    browserWorkspace.attach(popoutWindow, { poppedOut: true });
    syncPopoutBounds();
    popoutWindow.on("resize", syncPopoutBounds);
    popoutWindow.on("closed", () => {
      popoutWindow = null;
      if (mainWindow && !mainWindow.isDestroyed() && browserWorkspace) {
        browserWorkspace.attach(mainWindow, { poppedOut: false });
      }
    });
  } else if (popoutWindow && !popoutWindow.isDestroyed()) {
    const win = popoutWindow;
    popoutWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      browserWorkspace.attach(mainWindow, { poppedOut: false });
    }
    win.close();
  }
}

function ensureBrowserWorkspace() {
  if (!browserWorkspace) {
    browserWorkspace = new BrowserWorkspace({
      WebContentsView,
      session: resolveProfileSession("default"),
      resolveSession: resolveProfileSession,
      onChange(state) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("workspace:browser-state", state);
        if (popoutWindow && !popoutWindow.isDestroyed()) {
          const active = state.tabs.find(t => t.active);
          popoutWindow.setTitle(active?.title ? `${active.title} — Pilo Browser` : "Pilo Browser");
        }
      },
      onShortcut(action) {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("workspace:browser-shortcut", action);
      },
      onContextMenu: showBrowserContextMenu,
      onPopoutToggle: togglePopoutBrowser
    });
  }
  return browserWorkspace;
}

function isWorkspaceSender(event) {
  return Boolean(mainWindow && event.sender === mainWindow.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame);
}
let recordingSource = "interface";
ipcMain.handle("recording:source", (event, mode) => {
  if (!isWorkspaceSender(event)) throw new Error("Untrusted recording sender.");
  if (!["interface", "window"].includes(mode)) throw new Error("Unknown recording source.");
  recordingSource = mode;
});

function createWindow(port) {
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!mainWindow || request.frame !== mainWindow.webContents.mainFrame || request.securityOrigin.replace(/\/$/, "") !== `http://127.0.0.1:${port}`) { callback(null); return; }
    if (recordingSource === "interface") { callback({ video: request.frame }); return; }
    try {
      const sources = await desktopCapturer.getSources({ types: ["window"] });
      const source = sources.find(item => item.id === mainWindow.getMediaSourceId());
      callback(source ? { video: source } : null);
    } catch { callback(null); }
  });
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "Pilo",
    icon: path.join(PROJECT_ROOT, "static", "pilo-icon.png"),
    show: false,
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 14, y: 16 } } : {}),
    backgroundColor: "#f8f9fb",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });
  if (process.env.BROWSER_AGENT_LIVE_RELOAD === "1") {
    const devTitle = "Pilo — Development";
    mainWindow.setTitle(devTitle);
    mainWindow.on("page-title-updated", event => event.preventDefault());
  }

  mainWindow.once("ready-to-show", () => {
    if (!startInBackground) { mainWindow.maximize(); mainWindow.show(); }
    startInBackground = false;
  });
  mainWindow.loadURL(`http://127.0.0.1:${port}/`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const externalGoogleSignInUrl = getExternalGoogleSignInAppUrl(url, `http://127.0.0.1:${port}`);
    const candidate = externalGoogleSignInUrl || url;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        shell.openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed or unsupported external URLs.
    }
    return { action: "deny" };
  });

  // Create the Live Browser target early so Playwright can find it (not the UI webContents).
  ensureBrowserWorkspace().attach(mainWindow);

  mainWindow.webContents.on("did-start-loading", () => {
    if (browserWorkspace) { browserWorkspace.visible = false; browserWorkspace.layout(); }
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin !== `http://127.0.0.1:${port}`) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.on("resize", () => {
    browserWorkspace?.layout();
  });

  mainWindow.on("close", lifecycle.close);
  mainWindow.on("closed", () => { mainWindow = null; });
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: "Pilo",
            submenu: [
              { role: "about", label: "About Pilo" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide", label: "Hide Pilo" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" }
            ]
          }
        ]
      : []),
    {
      label: "File",
      submenu: [{ label: "Run in Background", accelerator: "CommandOrControl+Shift+B", click: lifecycle.background }, { role: "close" }, ...(!isMac ? [{ role: "quit" }] : [])]
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" }
      ]
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, ...(isMac ? [{ type: "separator" }, { role: "front" }] : [])]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.on("live-browser:bounds", (event, bounds) => {
  if (isWorkspaceSender(event) && !browserWorkspace?.poppedOut) browserWorkspace?.setBounds(bounds);
});
ipcMain.on("live-browser:visible", (event, visible) => {
  if (!isWorkspaceSender(event) || !browserWorkspace || browserWorkspace.poppedOut) return;
  browserWorkspace.visible = Boolean(visible);
  browserWorkspace.layout();
});
ipcMain.handle("workspace:reveal-download", (event, savePath) => {
  if (!isWorkspaceSender(event)) throw new Error("Untrusted workspace sender.");
  if (typeof savePath !== "string" || !allowedDownloadPaths.has(savePath)) throw new Error("Unknown download path.");
  shell.showItemInFolder(savePath);
});
ipcMain.handle("workspace:browser-state", (event) => {
  if (!isWorkspaceSender(event)) throw new Error("Untrusted workspace sender.");
  return ensureBrowserWorkspace().snapshot();
});
ipcMain.handle("workspace:browser-command", (event, input) => {
  if (!isWorkspaceSender(event)) throw new Error("Untrusted workspace sender.");
  return ensureBrowserWorkspace().command(input);
});
ipcMain.handle("auth:google-sign-in", async (event, handoff) => {
  if (!isWorkspaceSender(event)) throw new Error("Untrusted workspace sender.");
  const nonce = typeof handoff?.nonce === "string" ? handoff.nonce : "";
  const verifier = typeof handoff?.handoffVerifier === "string" ? handoff.handoffVerifier : "";
  const url = buildDesktopGoogleSignInUrl(serverPort, nonce);
  if (!url || !/^[a-f0-9]{48,128}$/i.test(verifier)) {
    throw new Error("Could not prepare secure Google sign-in.");
  }
  await shell.openExternal(url);
});

ipcMain.handle("workspace:background", event => {
  if (!isWorkspaceSender(event)) throw new Error("Untrusted workspace sender.");
  lifecycle.background();
});

function buildTray() {
  const icon = nativeImage.createFromPath(path.join(PROJECT_ROOT, "static", "pilo-icon.png")).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip("Pilo — running in background. Reopen to review progress or approvals.");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Pilo", click: showPilo },
    { label: "Run in Background", click: lifecycle.background },
    { type: "separator" },
    { label: "Quit Pilo", click: () => app.quit() }
  ]));
  tray.on("double-click", showPilo);
}

async function boot() {
  if (process.platform === "darwin" && app.dock) {
    const icon = nativeImage.createFromPath(path.join(PROJECT_ROOT, "static", "pilo-dock-icon-v4.png"));
    if (!icon.isEmpty()) app.dock.setIcon(icon);
  }
  buildMenu();
  buildTray();
  // Attach to an already-running server (e.g. `npm run dev` on 8765) without spawning dist/.
  const attachExisting = process.env.BROWSER_AGENT_ATTACH_EXISTING === "1";
  serverPort = await resolveServerPort(attachExisting);
  console.log(`[desktop] UI origin for Google sign-in: http://127.0.0.1:${serverPort}`);
  browserBroker = await startBrowserBroker(ensureBrowserWorkspace());
  if (!attachExisting) {
    startServer(serverPort);
    if (process.env.BROWSER_AGENT_LIVE_RELOAD === "1") startCompiler();
  }
  await waitForServer(serverPort);
  createWindow(serverPort);
}

let foregroundRequest = null;
function showPilo() {
  if (!serverPort || foregroundRequest) return;
  if (!serverProcess && process.env.BROWSER_AGENT_ATTACH_EXISTING !== "1") {
    startServer(serverPort);
    foregroundRequest = waitForServer(serverPort).then(() => lifecycle.foreground())
      .catch(error => console.error(`[desktop] Could not reopen Pilo: ${error.message}`))
      .finally(() => { foregroundRequest = null; });
  } else lifecycle.foreground();
}
app.on("second-instance", showPilo);
app.whenReady().then(() => ownsInstance ? boot() : undefined).catch((err) => {
  console.error(err);
  app.quit();
});

app.on("before-quit", () => {
  app.isQuitting = true;
  compilerProcess?.kill("SIGTERM");
  if (popoutWindow && !popoutWindow.isDestroyed()) popoutWindow.destroy();
  stopServer();
  browserWorkspace?.dispose();
  browserBroker?.server.close();
  tray?.destroy();
});

app.on("window-all-closed", () => {
  // The tray keeps background operation available on every desktop platform.
});

app.on("activate", showPilo);
