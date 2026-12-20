#!/usr/bin/env node
/** Install a small Finder app that rebuilds and launches this checkout on every fresh start. */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = path.resolve(__dirname, '..');
const quote = value => "'" + value.replace(/'/g, "'\\''") + "'";
const xml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function install(destination = path.join(os.homedir(), 'Desktop', 'Pilo.app')) {
  if (process.platform !== 'darwin') throw new Error('This desktop shortcut installer requires macOS.');
  const marker = path.join(destination, 'Contents', 'pilo-launcher.json');
  if (fs.existsSync(destination)) {
    if (!fs.existsSync(marker) || JSON.parse(fs.readFileSync(marker, 'utf8')).root !== root) {
      throw new Error('An unrelated Pilo.app already exists at the destination.');
    }
  }
  const contents = path.join(destination, 'Contents');
  fs.mkdirSync(path.join(contents, 'MacOS'), {recursive:true});
  fs.mkdirSync(path.join(contents, 'Resources'), {recursive:true});
  fs.writeFileSync(marker, JSON.stringify({root}));
  fs.writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Pilo</string>
<key>CFBundleName</key><string>Pilo</string>
<key>CFBundleDisplayName</key><string>Pilo</string>
<key>CFBundleIdentifier</key><string>com.pilo.local-launcher</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleIconFile</key><string>Pilo.icns</string>
<key>LSUIElement</key><true/>
<key>NSHumanReadableCopyright</key><string>${xml('Launches the current Pilo checkout')}</string>
</dict></plist>`);
  const executable = path.join(contents, 'MacOS', 'Pilo');
  fs.writeFileSync(executable, `#!/bin/zsh
export PATH=${quote(path.dirname(process.execPath))}:"/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
unset ELECTRON_RUN_AS_NODE
export BROWSER_AGENT_UI_PORT="${BROWSER_AGENT_UI_PORT:-8766}"
mkdir -p "$HOME/Library/Logs/Pilo"
cd ${quote(root)} || exit 1
(
${quote(process.execPath)} ${quote(path.join(root, 'scripts/desktopDev.js'))} >> "$HOME/Library/Logs/Pilo/launcher.log" 2>&1
result=$?
if [ "$result" -ne 0 ]; then
  /usr/bin/osascript -e 'display alert "Pilo could not start" message "See Library/Logs/Pilo/launcher.log in your home folder for details." as critical'
fi
exit "$result"
) </dev/null >/dev/null 2>&1 &
exit 0
`, {mode:0o755});
  fs.chmodSync(executable, 0o755);
  require('./macIcon.cjs').createMacIcon(path.join(root, 'static/pilo-dock-icon-v4.png'), path.join(contents, 'Resources/Pilo.icns'));
  console.log(`Installed ${destination}`);
  return destination;
}
if (require.main === module) install(process.argv[2]);
module.exports = {install};
