'use strict';
// Collect — where a saved file goes and what it is called. ONE naming rule with the Bridge: the folder and the name
// come from browser-bridge/grab-rules.js (grabPath), so a file saved here and the same file saved from the Bridge land
// at the same place. Only the extension differs: here it is the type the BYTES say, never the link's.
const path = require('node:path');
const rules = require('../../browser-bridge/grab-rules.js');

const KEPT = Object.freeze({   // what Cosmos keeps as a clip (dashboard/cosmos/clips.mjs sniff families; a test pins the match)
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
});
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

const keptExt = (mime) => (Object.prototype.hasOwnProperty.call(KEPT, mime) ? KEPT[mime] : null);

// { site, base }: the Bridge's folder for the host and its file name without the link's own extension.
function bridgeName(host, url, kind) {
  const rel = rules.grabPath(host, url, kind);            // 'WorkspaceHQ/grabs/<site>/<name>'
  const parts = rel.split('/');
  const site = parts[2] || 'unknown-host';
  let base = parts.slice(3).join('/') || '';
  base = base.replace(/\.[A-Za-z0-9]{2,5}$/, '');
  if (!base || base === '.' || RESERVED.test(base)) base = (kind === 'video' ? 'video' : 'image') + (base && base !== '.' ? '-' + base : '');
  return { site, base };
}

function fileName(host, url, kind, mime) {
  const { site, base } = bridgeName(host, url, kind);
  const ext = keptExt(mime);
  return { site, name: ext ? `${base}.${ext}` : base };
}

// A name not taken in `dir`: name.ext, then "name (2).ext" … `taken(fullPath)` answers synchronously.
function freeName(dir, name, taken, max = 999) {
  if (!taken(path.join(dir, name))) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; i <= max; i++) { const c = `${stem} (${i})${ext}`; if (!taken(path.join(dir, c))) return c; }
  return null;
}

module.exports = { KEPT, keptExt, bridgeName, fileName, freeName };
