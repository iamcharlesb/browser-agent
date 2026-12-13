/** Package the current Dock artwork into a native multi-resolution macOS icon. */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
function createMacIcon(source, destination) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'pilo-icon-'));
  try {
    const iconset = path.join(temporary, 'Pilo.iconset');
    fs.mkdirSync(iconset);
    const chunks = [];
    for (const [size, type] of [[128, 'ic07'], [256, 'ic08'], [512, 'ic09'], [1024, 'ic10']]) {
      const png = path.join(iconset, `icon_${size}.png`);
      execFileSync('/usr/bin/sips', ['-z', String(size), String(size), source, '--out', png], {stdio:'pipe'});
      const data = fs.readFileSync(png);
      const header = Buffer.alloc(8);
      header.write(type, 0, 'ascii');
      header.writeUInt32BE(data.length + 8, 4);
      chunks.push(header, data);
    }
    const header = Buffer.alloc(8);
    header.write('icns', 0, 'ascii');
    header.writeUInt32BE(8 + chunks.reduce((total, chunk) => total + chunk.length, 0), 4);
    fs.writeFileSync(destination, Buffer.concat([header, ...chunks]));
  } finally { fs.rmSync(temporary, {recursive:true, force:true}); }
}
module.exports = { createMacIcon };
