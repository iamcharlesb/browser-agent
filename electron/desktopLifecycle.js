/** Hiding keeps the renderer, browser targets and already authorized runs alive. */
function createDesktopLifecycle({ app, getMainWindow, getPopoutWindow, createWindow }) {
  const live = win => win && !win.isDestroyed();
  function background() {
    const main = getMainWindow();
    const popout = getPopoutWindow();
    if (live(popout)) popout.hide();
    if (live(main)) main.hide();
  }
  function foreground() {
    const main = getMainWindow();
    if (!live(main)) { createWindow(); return; }
    if (main.isMinimized()) main.restore();
    main.show();
    main.focus();
    const popout = getPopoutWindow();
    if (live(popout)) popout.show();
  }
  function close(event) {
    if (app.isQuitting) return;
    event.preventDefault();
    background();
  }
  return { background, foreground, close };
}
module.exports = { createDesktopLifecycle };
