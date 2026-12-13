/**
 * Preload bridge for the Pilo desktop shell.
 * Exposes a small IPC API so the renderer can dock the Live Browser WebContentsView.
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("openBotsDesktop", {
  isDesktop: true,
  platform: process.platform,
  runInBackground() { return ipcRenderer.invoke("workspace:background"); },
  prepareScreenCapture(mode) {
    return ipcRenderer.invoke("recording:source", mode);
  },
  startGoogleSignIn(nonce, handoffVerifier) {
    return ipcRenderer.invoke("auth:google-sign-in", { nonce, handoffVerifier });
  },
  reportBrowserBounds(bounds) {
    ipcRenderer.send("live-browser:bounds", bounds);
  },
  setLiveBrowserVisible(visible) {
    ipcRenderer.send("live-browser:visible", Boolean(visible));
  },
  browserCommand(input) {
    return ipcRenderer.invoke("workspace:browser-command", input);
  },
  getBrowserState() {
    return ipcRenderer.invoke("workspace:browser-state");
  },
  onBrowserState(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("workspace:browser-state", listener);
    return () => ipcRenderer.removeListener("workspace:browser-state", listener);
  },
  onBrowserShortcut(callback) {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on("workspace:browser-shortcut", listener);
    return () => ipcRenderer.removeListener("workspace:browser-shortcut", listener);
  },
  onBrowserDownload(callback) {
    const listener = (_event, item) => callback(item);
    ipcRenderer.on("workspace:browser-download", listener);
    return () => ipcRenderer.removeListener("workspace:browser-download", listener);
  },
  revealDownload(savePath) {
    return ipcRenderer.invoke("workspace:reveal-download", savePath);
  }
});
