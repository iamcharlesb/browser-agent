const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { BrowserWorkspace, resolveBrowserUrl } = require("./browserWorkspace");

function fixture(options = {}) {
  class View {
    constructor(options) {
      this.options = options;
      this.webContents = options.webContents || new EventEmitter();
      Object.assign(this.webContents, {
        url: "", title: "", destroyed: false, targetId: require("node:crypto").randomUUID(),
        getOrCreateDevToolsTargetId() { return this.targetId; },
        getURL() { return this.url; }, getTitle() { return this.title; },
        isLoading() { return false; }, isDestroyed() { return this.destroyed; },
        setUserAgent(ua) { this.ua = ua; },
        setWindowOpenHandler(handler) { this.popup = handler; },
        async loadURL(url) { this.url = url; this.emit("did-navigate"); },
        close() { this.destroyed = true; }
      });
    }
    setBounds(bounds) { this.bounds = bounds; }
    setVisible(visible) { this.visible = visible; }
  }
  const children = new Set();
  const window = { contentView: { addChildView(view) { children.add(view); }, removeChildView(view) { children.delete(view); } } };
  const workspace = new BrowserWorkspace({ WebContentsView: View, session: { getUserAgent: () => "Browser" }, ...options });
  workspace.attach(window);
  workspace.visible = true;
  workspace.setBounds({ x: 20, y: 30, width: 800, height: 600 });
  return { workspace, children };
}

test("tabs retain separate native views and only the selected tab is painted", async () => {
  const { workspace } = fixture();
  const first = workspace.active();
  first.view.webContents.pageState = "draft text";
  await workspace.command({ type: "new_tab", url: "https://example.com" });
  assert.equal(workspace.snapshot().tabs.length, 2);
  assert.equal(first.view.visible, false);
  assert.equal(first.view.bounds.width, 800);
  assert.equal(workspace.active().view.bounds.width, 800);
  await workspace.command({ type: "switch_tab", index: 0 });
  assert.equal(workspace.active(), first);
  assert.equal(first.view.webContents.pageState, "draft text");
  assert.equal(first.view.webContents.ua, undefined, "internal automation IDs must not be sent to sites in the user agent");
  assert.equal(workspace.snapshot().tabs[0].targetId, first.view.webContents.targetId);
});

test("UI refresh and pane hiding change bounds without reloading or destroying pages", async () => {
  const { workspace } = fixture();
  await workspace.command({ type: "navigate", url: "https://example.com/path" });
  const tab = workspace.active();
  workspace.visible = false;
  workspace.layout();
  workspace.visible = true;
  workspace.layout();
  assert.equal(workspace.active(), tab);
  assert.equal(tab.view.webContents.url, "https://example.com/path");
  assert.equal(tab.view.webContents.destroyed, false);
  assert.equal(tab.view.bounds.width, 800);
  assert.equal(tab.view.bounds.height, 600);
});

test("closing the last tab leaves a usable blank tab and destroys removed webContents", async () => {
  const { workspace, children } = fixture();
  const old = workspace.active();
  await workspace.command({ type: "close_tab", index: 0 });
  assert.equal(old.view.webContents.destroyed, true);
  assert.equal(children.size, 1);
  assert.equal(workspace.snapshot().tabs[0].url, "about:blank");
  workspace.dispose();
  assert.equal(children.size, 0);
});

test("popups become native tabs and unsupported schemes cannot enter the workspace", async () => {
  const { workspace } = fixture();
  const popup = workspace.active().view.webContents.popup({ url: "https://example.com/popup" });
  assert.equal(popup.action, "allow");
  const contents = popup.createWindow({ webPreferences: {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(contents, workspace.active().view.webContents);
  assert.equal(workspace.snapshot().tabs.length, 2);
  workspace.active().view.webContents.popup({ url: "file:///etc/passwd" });
  assert.equal(workspace.snapshot().tabs.length, 2);
  for (const url of ["javascript:alert(1)", "file:///tmp/a", "data:text/html,hello"]) {
    assert.throws(() => resolveBrowserUrl(url));
  }
  assert.equal(resolveBrowserUrl("example.com"), "https://example.com");
});

test("bounds reject non-finite values before reaching native layout", () => {
  const { workspace } = fixture();
  workspace.setBounds({ x: -4, y: Infinity, width: NaN, height: 999999 });
  assert.deepEqual(workspace.bounds, { x: 0, y: 0, width: 0, height: 20000 });
});

test("a self-closing OAuth popup can lose its webContents before destroyed", async () => {
  const { workspace, children } = fixture();
  const opener = workspace.active();
  const popup = opener.view.webContents.popup({ url: "https://example.com/callback" });
  const contents = popup.createWindow({ webPreferences: {} });
  const tab = workspace.active();
  tab.view.webContents = undefined;
  contents.destroyed = true;
  assert.doesNotThrow(() => contents.emit("destroyed"));
  assert.doesNotThrow(() => workspace.removeTab(tab));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workspace.active(), opener);
  assert.equal(children.size, 1);
  assert.equal(workspace.pendingPopups, 0);
});

test("OAuth popups retain Electron's supplied webContents and safe preferences", async () => {
  const { workspace } = fixture();
  const opener=workspace.active().view.webContents;
  const supplied=new EventEmitter();
  const popup=opener.popup({url:"https://accounts.google.com/signin"});
  const contents=popup.createWindow({webContents:supplied,webPreferences:{nodeIntegration:true,contextIsolation:false,sandbox:false,preload:"untrusted.js"}});
  assert.equal(contents,supplied,"createWindow must return the exact Electron-created popup renderer");
  const prefs=workspace.active().view.options.webPreferences;
  assert.equal(prefs.nodeIntegration,false);assert.equal(prefs.contextIsolation,true);assert.equal(prefs.sandbox,true);assert.equal(prefs.preload,undefined);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(workspace.pendingPopups,0);
  assert.equal(workspace.tabs.length,2);
});

test("new-tab commands await navigation and snapshots replace stale blank titles", async () => {
  const { workspace } = fixture();
  const previous = workspace.active();
  await workspace.command({ type: "navigate", url: "https://analytics.example.test/" });
  await workspace.command({ type: "new_tab", url: "https://reddit.example.test/" });
  assert.equal(workspace.tabs.length, 2);
  assert.equal(previous.view.webContents.getURL(), "https://analytics.example.test/");
  workspace.active().view.webContents.title = "about:blank";
  assert.equal(workspace.snapshot().tabs[1].url, "https://reddit.example.test/");
  assert.equal(workspace.snapshot().tabs[1].title, "reddit.example.test");
  workspace.active().view.webContents.title = "Reddit";
  assert.equal(workspace.snapshot().tabs[1].title, "Reddit");
  await workspace.command({ type: "navigate", url: "https://reddit.example.test/r/testing" });
  assert.equal(workspace.tabs.length, 2, "current-tab navigation must not create a duplicate");
});

test("profile switching isolates Electron sessions and tracks favicons", async () => {
  const sessions = new Map();
  const resolveSession = (id) => {
    if (!sessions.has(id)) sessions.set(id, { id });
    return sessions.get(id);
  };
  class View {
    constructor(options) {
      this.options = options;
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        url: "", title: "", destroyed: false, targetId: require("node:crypto").randomUUID(),
        navigationHistory: { canGoBack: () => true, canGoForward: () => false, goBack() {}, goForward() {} },
        getOrCreateDevToolsTargetId() { return this.targetId; },
        getURL() { return this.url; }, getTitle() { return this.title; },
        isLoading() { return false; }, isDestroyed() { return this.destroyed; },
        setWindowOpenHandler(handler) { this.popup = handler; },
        async loadURL(url) { this.url = url; this.emit("did-navigate"); },
        close() { this.destroyed = true; }
      });
    }
    setBounds(bounds) { this.bounds = bounds; }
    setVisible(visible) { this.visible = visible; }
  }
  const children = new Set();
  const window = { contentView: { addChildView(view) { children.add(view); }, removeChildView(view) { children.delete(view); } } };
  const workspace = new BrowserWorkspace({ WebContentsView: View, resolveSession });
  workspace.attach(window);
  await workspace.command({ type: "navigate", url: "https://example.com" });
  workspace.active().view.webContents.emit("page-favicon-updated", {}, ["javascript:alert(1)", "https://example.com/favicon.ico"]);
  const snap = workspace.snapshot();
  assert.equal(snap.profileId, "default");
  assert.equal(snap.tabs[0].favicon, "https://example.com/favicon.ico");
  assert.equal(snap.tabs[0].canGoBack, true);
  assert.equal(snap.tabs[0].canGoForward, false);

  const profileId = "11111111-1111-4111-8111-111111111111";
  const oldTab = workspace.active();
  const switched = await workspace.command({ type: "set_profile", profileId });
  assert.equal(oldTab.view.webContents.destroyed, true);
  assert.equal(switched.profileId, profileId);
  assert.equal(workspace.active().view.options.webPreferences.session.id, profileId);
  assert.equal(switched.tabs.length, 1);
  assert.equal(switched.tabs[0].url, "about:blank");
});

test("popout command invokes toggle handler and re-attaching moves views cleanly", async () => {
  const win1Children = new Set();
  const win2Children = new Set();
  const win1 = { contentView: { addChildView(v) { win1Children.add(v); }, removeChildView(v) { win1Children.delete(v); } } };
  const win2 = { contentView: { addChildView(v) { win2Children.add(v); }, removeChildView(v) { win2Children.delete(v); } } };
  let popoutRequested = null;
  class View {
    constructor() {
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {
        url: "", title: "", destroyed: false, targetId: require("node:crypto").randomUUID(),
        getOrCreateDevToolsTargetId() { return this.targetId; },
        getURL() { return this.url; }, getTitle() { return this.title; },
        isLoading() { return false; }, isDestroyed() { return this.destroyed; },
        setWindowOpenHandler() {},
        async loadURL(url) { this.url = url; this.emit("did-navigate"); },
        close() { this.destroyed = true; }
      });
    }
    setBounds(b) { this.bounds = b; }
    setVisible(v) { this.visible = v; }
  }
  const workspace = new BrowserWorkspace({
    WebContentsView: View,
    session: {},
    onPopoutToggle: (enable) => {
      popoutRequested = enable;
      workspace.attach(enable ? win2 : win1, { poppedOut: enable });
    }
  });
  workspace.attach(win1);
  assert.equal(win1Children.size, 1);
  await workspace.command({ type: "popout", enabled: true });
  assert.equal(popoutRequested, true);
  assert.equal(workspace.snapshot().poppedOut, true);
  assert.equal(win1Children.size, 0);
  assert.equal(win2Children.size, 1);
  await workspace.command({ type: "popout", enabled: false });
  assert.equal(workspace.snapshot().poppedOut, false);
  assert.equal(win1Children.size, 1);
  assert.equal(win2Children.size, 0);
});


test("popup lifecycle events cannot query DevTools targets before createWindow returns", async () => {
  const { workspace } = fixture();
  const before = workspace.snapshot();
  const create = workspace.active().view.webContents.popup({url:"https://example.com/shipping"});
  const contents = create.createWindow({webPreferences:{}});
  const original = contents.getOrCreateDevToolsTargetId;
  contents.getOrCreateDevToolsTargetId = () => { throw Error("opener is still waiting"); };
  contents.emit("did-start-loading");
  assert.equal(workspace.snapshot(), before, "reuse the last stable state during the synchronous popup handoff");
  contents.getOrCreateDevToolsTargetId = original;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workspace.snapshot().tabs.length, 2);
  assert.equal(workspace.pendingPopups, 0);
});

test("relaunch restores ordered tabs and selection independently per persistent profile", async t => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pilo-session-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const resolveSession = id => ({ storagePath: path.join(root, id) });
  const launch = () => fixture({ session: resolveSession("default"), resolveSession }).workspace;
  const workspace = launch();
  await workspace.command({ type: "navigate", url: "https://example.org/one" });
  workspace.newTab("https://example.org/two?q=test");
  workspace.newTab("https://example.org/closed");
  await workspace.command({ type: "close_tab", index: 2 });
  await workspace.command({ type: "switch_tab", index: 0 });
  const other = "11111111-1111-4111-8111-111111111111";
  workspace.setProfile(other);
  assert.equal(workspace.active().view.webContents.url, "about:blank");
  await workspace.command({ type: "navigate", url: "https://example.org/other" });
  workspace.dispose();
  const reopened = launch();
  assert.deepEqual(reopened.snapshot().tabs.map(tab => tab.url), ["https://example.org/one", "https://example.org/two?q=test"]);
  assert.equal(reopened.snapshot().tabs[0].active, true);
  reopened.setProfile(other);
  assert.equal(reopened.active().view.webContents.url, "https://example.org/other");
  reopened.dispose();
  const file = path.join(root, "default", "pilo-tabs.json");
  fs.writeFileSync(file, "corrupt");
  const recovered = launch();
  assert.equal(recovered.active().view.webContents.url, "about:blank");
  recovered.newTab("https://example.org/?access_token=sensitive");
  recovered.dispose();
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).urls, ["about:blank", "about:blank"]);
});
