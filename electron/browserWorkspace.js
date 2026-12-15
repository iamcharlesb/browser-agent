/** Desktop-owned browser workspace. Its lifetime is independent of the UI and agent server. */
const { randomUUID } = require("node:crypto");
const { createServer } = require("node:http");

function resolveBrowserUrl(value) {
  const input = String(value || "about:blank").trim();
  const target = input === "about:blank" || /^[a-z][a-z\d+.-]*:/i.test(input)
    ? input : input.includes(".") && !input.includes(" ")
      ? `https://${input}` : `https://www.google.com/search?q=${encodeURIComponent(input)}`;
  const parsed = new URL(target);
  if (!["http:", "https:"].includes(parsed.protocol) && target !== "about:blank") {
    throw new Error("Browser navigation supports HTTP, HTTPS, and about:blank.");
  }
  return target;
}

function safeFaviconUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

const fs = require("node:fs");
const path = require("node:path");

// Never replay credentials, sign-in callbacks or non-web schemes on startup.
function restorableUrl(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        /\b(?:logout|signout|oauth2?|callback|reset-password|magic-link)\b/i.test(url.pathname) ||
        /(?:token|secret|password|signature|api_key|[?&#]code=)/i.test(url.search + url.hash)) return "about:blank";
    return url.href;
  } catch { return "about:blank"; }
}

class BrowserWorkspace {
  constructor({ WebContentsView, session, resolveSession, onChange = () => {}, onShortcut = () => {}, onContextMenu = null, onPopoutToggle = null }) {
    this.WebContentsView = WebContentsView;
    this.profileId = "default";
    this.resolveSession = typeof resolveSession === "function" ? resolveSession : () => session;
    this.session = session || this.resolveSession("default");
    this.onChange = onChange;
    this.onShortcut = onShortcut;
    this.onContextMenu = typeof onContextMenu === "function" ? onContextMenu : null;
    this.onPopoutToggle = typeof onPopoutToggle === "function" ? onPopoutToggle : null;
    this.tabs = [];
    this.pendingPopups = 0;
    this.lastSnapshot = { activeTabId: null, profileId: this.profileId, poppedOut: false, tabs: [] };
    this.activeId = null;
    this.window = null;
    this.poppedOut = false;
    this.visible = false;
    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
  }

  attach(window, { poppedOut = false } = {}) {
    if (this.window && this.window !== window) {
      for (const tab of this.tabs) {
        try { this.window.contentView.removeChildView(tab.view); } catch {}
      }
    }
    this.window = window;
    this.poppedOut = Boolean(poppedOut);
    for (const tab of this.tabs) window.contentView.addChildView(tab.view);
    if (!this.tabs.length) this.restoreTabs();
    this.layout();
    this.changed();
  }

  active() { return this.tabs.find(tab => tab.id === this.activeId); }

  snapshot() {
    // Chromium's opener is synchronously waiting for createWindow to return.
    // Looking up any DevTools target during that handoff can deadlock the opener.
    if (this.pendingPopups) return this.lastSnapshot;
    return this.lastSnapshot = {
      activeTabId: this.activeId,
      profileId: this.profileId,
      poppedOut: this.poppedOut,
      tabs: this.tabs.map((tab, index) => {
        const wc = tab.view.webContents;
        const nav = wc.navigationHistory;
        return {
          id: tab.id,
          targetId: wc.getOrCreateDevToolsTargetId(),
          index,
          url: wc.getURL() || "about:blank",
          title: this.tabTitle(tab),
          favicon: tab.favicon || "",
          active: tab.id === this.activeId,
          loading: wc.isLoading(),
          canGoBack: Boolean(nav?.canGoBack?.()),
          canGoForward: Boolean(nav?.canGoForward?.())
        };
      })
    };
  }

  tabTitle(tab) {
    const title = tab.view.webContents.getTitle();
    const url = tab.view.webContents.getURL();
    if (title && !["about:blank", "New Tab"].includes(title)) return title;
    if (url && url !== "about:blank") {
      try { return new URL(url).hostname || url; } catch { return url; }
    }
    return "New Tab";
  }

  restoreTabs() {
    let saved;
    const dir = this.session?.storagePath;
    if (dir) {
      try { saved = JSON.parse(fs.readFileSync(path.join(dir, "pilo-tabs.json"), "utf8")); }
      catch { /* First launch or damaged session file. */ }
    }
    const urls = Array.isArray(saved?.urls) && saved.urls.length ? saved.urls : ["about:blank"];
    this.restoring = true;
    try {
      for (const url of urls) this.newTab(restorableUrl(url));
      this.activeId = this.tabs[saved?.selected]?.id || this.tabs[0].id;
    } finally { this.restoring = false; }
  }

  saveTabs() {
    clearTimeout(this.saveTimer);
    const dir = this.session?.storagePath;
    if (!dir || !this.tabs.length || this.pendingPopups) return;
    try {
      const urls = this.tabs.map(tab => restorableUrl(tab.view.webContents.getURL() || tab.initialUrl));
      const selected = this.tabs.indexOf(this.active());
      const file = path.join(dir, "pilo-tabs.json");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file + ".tmp", JSON.stringify({ urls, selected }), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    } catch { console.warn("Could not save Pilo browser tabs."); }
  }

  changed() {
    if (this.pendingPopups || this.restoring) return;
    this.onChange(this.snapshot());
    if (this.session?.storagePath && this.tabs.length) {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.saveTabs(), 500);
    }
  }

  newTab(url, popupOptions = null) {
    const target = resolveBrowserUrl(url);
    const id = randomUUID();
    if (popupOptions) this.pendingPopups++;
    let view;
    try { view = new this.WebContentsView({
      // Electron may have already created the popup's renderer. Replacing it breaks
      // opener/postMessage and can throw when createWindow returns a different page.
      ...(popupOptions?.webContents ? { webContents: popupOptions.webContents } : {}),
      webPreferences: {
      ...popupOptions?.webPreferences,
      preload: undefined,
      session: this.session, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false
    } }); } catch (error) {
      if (popupOptions) this.pendingPopups--;
      throw error;
    }
    // Keep browser identity unmodified. Automation target IDs stay on the private broker.
    const tab = { id, view, favicon: "", initialUrl: target };
    this.tabs.push(tab);
    this.activeId = id;
    this.window?.contentView.addChildView(view);
    for (const event of ["did-navigate", "did-navigate-in-page", "page-title-updated", "did-start-loading", "did-stop-loading"]) {
      view.webContents.on(event, () => {
        if (event === "did-navigate") tab.favicon = "";
        this.changed();
      });
    }
    view.webContents.on("page-favicon-updated", (_event, favicons) => {
      const next = Array.isArray(favicons) ? favicons.map(safeFaviconUrl).find(Boolean) || "" : "";
      if (next !== tab.favicon) {
        tab.favicon = next;
        this.changed();
      }
    });
    view.webContents.on("context-menu", (_event, params) => {
      if (this.onContextMenu) this.onContextMenu(tab, params);
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (!input || input.type !== "keyDown") return;
      const mod = process.platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
      if (!mod) return;
      const key = String(input.key || "").toLowerCase();
      if (key === "l" && !input.shift && !input.alt) {
        event.preventDefault();
        this.onShortcut("focus_address");
      } else if (key === "t" && !input.shift && !input.alt) {
        event.preventDefault();
        this.newTab("about:blank");
        this.onShortcut("focus_address");
      } else if (key === "w" && !input.shift && !input.alt) {
        event.preventDefault();
        this.removeTab(tab);
      } else if (key === "r" && !input.alt) {
        event.preventDefault();
        view.webContents.reload();
      } else if (key === "[" && !input.shift && !input.alt) {
        event.preventDefault();
        if (view.webContents.navigationHistory?.canGoBack?.()) view.webContents.navigationHistory.goBack();
      } else if (key === "]" && !input.shift && !input.alt) {
        event.preventDefault();
        if (view.webContents.navigationHistory?.canGoForward?.()) view.webContents.navigationHistory.goForward();
      } else if (key === "i" && input.alt) {
        event.preventDefault();
        if (view.webContents.isDevToolsOpened?.()) view.webContents.closeDevTools();
        else view.webContents.openDevTools?.({ mode: "detach" });
      }
    });
    view.webContents.on("will-navigate", (event, url) => {
      try { resolveBrowserUrl(url); } catch { event.preventDefault(); }
    });
    view.webContents.setWindowOpenHandler(({ url }) => {
      try { resolveBrowserUrl(url); } catch { return { action: "deny" }; }
      // Electron performs popup navigation itself, preserving opener/postMessage and POST data.
      return { action: "allow", createWindow: options => this.newTab(url, options).view.webContents };
    });
    view.webContents.on("destroyed", () => {
      if (this.tabs.includes(tab)) this.removeTab(tab);
    });
    if (!popupOptions) {
      tab.navigation = view.webContents.loadURL(target);
      // Startup/popup callers may not await; still handle load failures.
      void tab.navigation.catch(() => this.changed());
    }
    if (popupOptions) {
      // Return the new webContents before asking Chromium for its DevTools target ID.
      // The opener is waiting synchronously for createWindow to return.
      setImmediate(() => { this.pendingPopups--; this.layout(); this.changed(); });
    } else {
      this.layout();
      this.changed();
    }
    return tab;
  }

  layout() {
    for (const tab of this.tabs) {
      // Hiding the pane must not turn the actual webpage into a zero-sized viewport.
      tab.view.setBounds({
        ...this.bounds,
        width: this.bounds.width || 1280,
        height: this.bounds.height || 800
      });
      tab.view.setVisible(this.visible && tab.id === this.activeId);
    }
  }

  setBounds(bounds) {
    const safe = {};
    for (const key of ["x", "y", "width", "height"]) {
      const value = Number(bounds?.[key]);
      safe[key] = Number.isFinite(value) ? Math.max(0, Math.min(20000, Math.round(value))) : 0;
    }
    this.bounds = safe;
    this.layout();
  }

  setProfile(profileId) {
    const nextId = typeof profileId === "string" && /^(?:default|[0-9a-f-]{36})$/.test(profileId) ? profileId : "default";
    if (nextId === this.profileId) return this.snapshot();
    const attachedWindow = this.window;
    this.saveTabs();
    this.profileId = nextId;
    this.session = this.resolveSession(nextId);
    const oldTabs = this.tabs;
    this.tabs = [];
    this.activeId = null;
    for (const tab of oldTabs) {
      attachedWindow?.contentView.removeChildView(tab.view);
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    if (attachedWindow) this.restoreTabs();
    this.layout();
    this.changed();
    return this.snapshot();
  }

  async command(input) {
    const type = input?.type;
    let tab = this.active();
    if (type === "set_profile") {
      return this.setProfile(input.profileId);
    } else if (type === "new_tab") {
      const opened = this.newTab(input.url);
      await opened.navigation;
    } else if (type === "switch_tab" || type === "close_tab") {
      const target = this.tabs[Number(input.index)];
      if (!target) throw new Error("Browser tab no longer exists.");
      if (type === "switch_tab") this.activeId = target.id;
      else {
        this.removeTab(target);
      }
    } else {
      if (!tab) tab = this.newTab("about:blank");
      const wc = tab.view.webContents;
      if (type === "navigate") await wc.loadURL(resolveBrowserUrl(input.url));
      else if (type === "back") { if (wc.navigationHistory?.canGoBack?.()) wc.navigationHistory.goBack(); }
      else if (type === "forward") { if (wc.navigationHistory?.canGoForward?.()) wc.navigationHistory.goForward(); }
      else if (type === "reload") wc.reload();
      else if (type === "stop") wc.stop?.();
      else if (type === "devtools") {
        if (wc.isDevToolsOpened?.()) wc.closeDevTools();
        else wc.openDevTools?.({ mode: "detach" });
      } else if (type === "popout") {
        if (this.onPopoutToggle) this.onPopoutToggle(typeof input.enabled === "boolean" ? input.enabled : !this.poppedOut);
      } else if (type === "zoom") {
        const current = typeof wc.getZoomLevel === "function" ? wc.getZoomLevel() : 0;
        const next = input.direction === "in" ? Math.min(5, current + 0.5)
          : input.direction === "out" ? Math.max(-3, current - 0.5) : 0;
        wc.setZoomLevel?.(next);
      } else throw new Error("Unsupported browser workspace command.");
    }
    this.layout();
    this.changed();
    return this.snapshot();
  }

  removeTab(tab) {
    const index = this.tabs.indexOf(tab);
    // A page may close itself during OAuth. Electron then clears the view's
    // webContents before emitting destroyed; repeated close events are harmless.
    if (index < 0) return;
    const contents = tab.view.webContents;
    this.tabs = this.tabs.filter(item => item !== tab);
    this.window?.contentView.removeChildView(tab.view);
    if (contents && !contents.isDestroyed()) contents.close();
    if (this.activeId === tab.id) this.activeId = this.tabs[Math.min(index, this.tabs.length - 1)]?.id || null;
    if (!this.tabs.length && this.window) this.newTab("about:blank");
    this.layout();
    this.changed();
  }

  dispose() {
    this.saveTabs();
    const tabs = this.tabs;
    this.tabs = [];
    for (const tab of tabs) {
      this.window?.contentView.removeChildView(tab.view);
      if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    }
    this.tabs = [];
    this.activeId = null;
    this.window = null;
  }
}

/** Private loopback control plane for the agent process; never exposed to visited pages. */
async function startBrowserBroker(workspace) {
  const token = randomUUID();
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.authorization !== `Bearer ${token}` || req.headers.origin) {
      res.writeHead(403).end(JSON.stringify({ detail: "Forbidden" }));
      return;
    }
    try {
      if (req.method === "GET" && req.url === "/state") {
        res.end(JSON.stringify(workspace.snapshot()));
      } else if (req.method === "POST" && req.url === "/command") {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 8192) throw new Error("Command too large.");
        }
        res.end(JSON.stringify(await workspace.command(JSON.parse(raw))));
      } else res.writeHead(404).end(JSON.stringify({ detail: "Not found" }));
    } catch (error) { res.writeHead(400).end(JSON.stringify({ detail: error.message })); }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, token, url: `http://127.0.0.1:${server.address().port}` };
}

module.exports = { BrowserWorkspace, resolveBrowserUrl, startBrowserBroker };
