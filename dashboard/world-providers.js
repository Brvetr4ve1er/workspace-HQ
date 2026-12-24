// MAPS HQ map providers (CONTRACT "data/world/providers.json"). The ONE registry of what can be plugged in, which
// key each one needs and which hosts the map page may then talk to. Pure except readConfig / writeConfig.
//
//   data/world/providers.json, written by tools/world-providers.mjs, gitignored:
//   { v:1, basemap:<id>, ground:'real'|'city', keys:{google?,maptiler?,protomaps?}, url?, custom?:{kind,url,hosts?,attribution?} }
//
//   The CSP names ONLY the hosts of the basemap in use, and only that basemap's key ever leaves for the page
//   (GET /world/providers, behind the map's own key). Switching needs a page reload, never a rebuild.
//
// To add a provider: one entry here, one case in maps-hq/src/providers/basemaps.ts (a test compares the two).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Open data drawn with a real ground, no key: buildings from Overture's public file (any basemap), relief and contour
// lines from the Terrain Tiles on AWS (not over Google's tiles: its terms keep other maps' content off them).
const OVERTURE = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com';
const TERRAIN = 'https://s3.amazonaws.com';

const BASEMAPS = {
  openfreemap: { label: 'OpenFreeMap', needs: null, hosts: ['https://tiles.openfreemap.org'], ground: 'real', terrain: true },
  'google-satellite': { label: 'Google satellite', needs: 'key', key: 'google', hosts: ['https://tile.googleapis.com'], ground: 'real' },
  'google-hybrid': { label: 'Google satellite with labels', needs: 'key', key: 'google', hosts: ['https://tile.googleapis.com'], ground: 'real' },
  'google-roadmap': { label: 'Google roads', needs: 'key', key: 'google', hosts: ['https://tile.googleapis.com'], ground: 'real' },
  'google-3d': { label: 'Google 3D city', needs: 'key', key: 'google', hosts: ['https://tile.googleapis.com'], ground: 'real', wasm: true },
  maptiler: { label: 'MapTiler', needs: 'key', key: 'maptiler', hosts: ['https://api.maptiler.com'], ground: 'real', terrain: true },
  protomaps: { label: 'Protomaps', needs: 'key', key: 'protomaps', hosts: ['https://api.protomaps.com', 'https://protomaps.github.io'], ground: 'real', terrain: true },
  pmtiles: { label: 'Your own PMTiles file', needs: 'url', hosts: ['https://protomaps.github.io'], ground: 'real', terrain: true },
  custom: { label: 'Custom style or raster tiles', needs: 'custom', hosts: [] },
  none: { label: 'No basemap', needs: null, hosts: [] },
};
const KEY_NAMES = ['google', 'maptiler', 'protomaps'];
const KEY_RE = /^[\w.-]{8,200}$/;
const DEFAULT = { v: 1, basemap: 'openfreemap', ground: 'real', keys: {} };

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// https only, or the app's own loopback. No credentials, and nothing that could break out of a CSP header.
function cleanUrl(u) {
  if (typeof u !== 'string' || u.length > 500 || /[\s;,'"<>\\]/.test(u)) return null;
  let p;
  try { p = new URL(u.replace(/\{(z|x|y)\}/g, '0')); } catch { return null; }
  if (p.username || p.password) return null;
  if (p.protocol !== 'https:' && !(p.protocol === 'http:' && p.hostname === '127.0.0.1')) return null;
  return u;
}
const originOf = (u) => new URL(u.replace(/\{(z|x|y)\}/g, '0')).origin;
const cleanHost = (h) => { const u = cleanUrl(h); return u ? originOf(u) : null; };

function cleanConfig(raw) {
  if (!isObj(raw) || raw.v !== 1) return { ...DEFAULT, keys: {} };
  const basemap = Object.hasOwn(BASEMAPS, raw.basemap) ? raw.basemap : DEFAULT.basemap;
  const keys = {};
  for (const k of KEY_NAMES) if (isObj(raw.keys) && typeof raw.keys[k] === 'string' && KEY_RE.test(raw.keys[k])) keys[k] = raw.keys[k];
  const out = { v: 1, basemap, ground: raw.ground === 'real' || raw.ground === 'city' ? raw.ground : (BASEMAPS[basemap].ground || 'city'), keys };
  if (basemap === 'google-3d') out.ground = 'real'; // a drawn city cannot stand inside the photographed one
  const url = cleanUrl(raw.url);
  if (url) out.url = url;
  if (isObj(raw.custom) && (raw.custom.kind === 'style' || raw.custom.kind === 'raster')) {
    const cu = cleanUrl(raw.custom.url);
    if (cu) {
      out.custom = {
        kind: raw.custom.kind, url: cu,
        hosts: (Array.isArray(raw.custom.hosts) ? raw.custom.hosts : []).slice(0, 12).map(cleanHost).filter(Boolean),
        attribution: typeof raw.custom.attribution === 'string' ? raw.custom.attribution.slice(0, 200) : '',
      };
    }
  }
  return out;
}

// What is still missing for the chosen basemap, in words; null when it is ready.
function missing(cfg) {
  const b = BASEMAPS[cfg.basemap];
  if (b.needs === 'key' && !cfg.keys[b.key]) return `${b.label} needs a key: node tools/world-providers.mjs key ${b.key}`;
  if (b.needs === 'url' && !cfg.url) return `${b.label} needs its address: node tools/world-providers.mjs url <https://...pmtiles>`;
  if (b.needs === 'custom' && !cfg.custom) return `${b.label} needs an address: node tools/world-providers.mjs custom style|raster <https://...>`;
  return null;
}

// Which open layers the page may fetch. 'none' stays a promise: no outside request at all.
const openData = (cfg) => {
  const on = cfg.ground === 'real' && cfg.basemap !== 'none' && !missing(cfg);
  return { live: on, terrain: on && !!BASEMAPS[cfg.basemap].terrain };
};

function hostsFor(cfg) {
  if (missing(cfg)) return [];
  const h = [...BASEMAPS[cfg.basemap].hosts];
  if (cfg.basemap === 'pmtiles') h.push(originOf(cfg.url));
  if (cfg.basemap === 'custom') h.push(originOf(cfg.custom.url), ...cfg.custom.hosts);
  const open = openData(cfg);
  if (open.live) h.push(OVERTURE);
  if (open.terrain) h.push(TERRAIN);
  return [...new Set(h)];
}

function cspFor(cfg) {
  const extra = hostsFor(cfg).map((h) => ' ' + h).join('');
  // Google's 3D meshes are Draco-compressed: the bundled decoder may compile then, and only then. Never an outside script.
  const wasm = BASEMAPS[cfg.basemap].wasm && !missing(cfg) ? " 'wasm-unsafe-eval'" : '';
  return [
    "default-src 'self'", `script-src 'self'${wasm}`, "style-src 'self' 'unsafe-inline'", `img-src 'self' data: blob:${extra}`,
    "font-src 'self'", "worker-src 'self' blob:", "child-src 'self' blob:", `connect-src 'self'${extra}`,
    "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'",
  ].join('; ');
}

// What the page is told: the basemap in use and that one key. Other stored keys stay here.
function clientView(cfg) {
  const b = BASEMAPS[cfg.basemap];
  const out = { basemap: cfg.basemap, label: b.label, ground: cfg.ground, missing: missing(cfg), ...openData(cfg) };
  if (b.needs === 'key' && cfg.keys[b.key]) out.key = cfg.keys[b.key];
  if (b.needs === 'url' && cfg.url) out.url = cfg.url;
  if (b.needs === 'custom' && cfg.custom) out.custom = { kind: cfg.custom.kind, url: cfg.custom.url, attribution: cfg.custom.attribution };
  return out;
}

const fileOf = (dataDir) => path.join(dataDir, 'world', 'providers.json');
// → { config, error }. No file = the default. A damaged file is said, never treated as an empty one.
function readConfig(dataDir) {
  let text;
  try { text = fs.readFileSync(fileOf(dataDir), 'utf8'); } catch (e) { return { config: cleanConfig(null), error: e.code === 'ENOENT' ? null : 'data/world/providers.json is unreadable' }; }
  try {
    const raw = JSON.parse(text);
    if (!isObj(raw) || raw.v !== 1) throw new Error('shape');
    return { config: cleanConfig(raw), error: null };
  } catch { return { config: cleanConfig(null), error: 'data/world/providers.json is damaged: fix it or move it aside' }; }
}
function writeConfig(dataDir, cfg) {
  const f = fileOf(dataDir);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, f);
}

module.exports = { BASEMAPS, KEY_NAMES, KEY_RE, cleanConfig, cleanUrl, cleanHost, missing, hostsFor, cspFor, clientView, readConfig, writeConfig };
