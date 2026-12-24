// The map provider switchboard for MAPS HQ. Writes data/world/providers.json (gitignored); reload the map, no rebuild.
//   node tools/world-providers.mjs                      what is plugged in, what else there is
//   node tools/world-providers.mjs key google           asks for the key (never typed on the command line, never printed)
//   node tools/world-providers.mjs use google-hybrid
//   node tools/world-providers.mjs ground real|city     the real place, or the drawn city
//   node tools/world-providers.mjs url https://…/my.pmtiles
//   node tools/world-providers.mjs custom style|raster https://… [extra host …]
//   node tools/world-providers.mjs test                 asks the provider for one real answer, as the map page would
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = require(path.join(ROOT, 'dashboard', 'world-providers.js'));
const DATA = process.env.HQ_DATA_DIR || path.join(ROOT, 'data');
const REFERER = 'http://127.0.0.1:47821/';
const die = (m) => { console.error(m); process.exit(1); };

const [cmd = 'list', ...args] = process.argv.slice(2);
const { config, error } = P.readConfig(DATA);
if (error) die(error);
const save = (next) => {
  P.writeConfig(DATA, P.cleanConfig(next));
  const now = P.readConfig(DATA).config;
  console.log(`Basemap: ${P.BASEMAPS[now.basemap].label}, ground: ${now.ground}. ${P.missing(now) ?? 'Ready: reload the map.'}`);
};

function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
    let asked = false;
    if (process.stdin.isTTY) rl._writeToOutput = (s) => { if (!asked) { process.stdout.write(s); asked = true; } };
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
  });
}

async function get(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { Referer: REFERER, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) });
  if (r.ok) return r;
  let why = '';
  try { why = (await r.json())?.error?.message ?? ''; } catch { /* not JSON */ }
  throw new Error(`${r.status} ${why}`.trim());
}
function hqTile(z) {
  let hq = null;
  try { hq = JSON.parse(fs.readFileSync(path.join(DATA, 'world', 'pins.json'), 'utf8')).hq; } catch { /* no pins yet */ }
  const lng = Number(hq?.lng) || 3.0588, lat = Number(hq?.lat) || 36.7538, n = 2 ** z, r = (lat * Math.PI) / 180;
  return `${z}/${Math.floor(((lng + 180) / 360) * n)}/${Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)}`;
}

async function test(c) {
  const gap = P.missing(c);
  if (gap) die(gap);
  const b = c.basemap, key = encodeURIComponent(c.keys[P.BASEMAPS[b].key] ?? '');
  if (b === 'none') return console.log('Nothing to test: no basemap.');
  if (b === 'google-3d') {
    // the answer is only the top of the tree: it says the key works, not that Google has 3D buildings at this place
    await (await get('https://tile.googleapis.com/v1/3dtiles/root.json', { headers: { 'X-GOOG-API-KEY': c.keys.google } })).body?.cancel();
    return console.log('OK. Google accepts the key for 3D tiles. Whether your city has 3D buildings only shows on the map (or in Google Earth).');
  }
  if (b.startsWith('google-')) {
    const body = b === 'google-roadmap' ? { mapType: 'roadmap' } : { mapType: 'satellite', ...(b === 'google-hybrid' ? { layerTypes: ['layerRoadmap'] } : {}) };
    const s = await (await get(`https://tile.googleapis.com/v1/createSession?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, language: 'en-US', region: 'US' }) })).json();
    const t = await get(`https://tile.googleapis.com/v1/2dtiles/${hqTile(15)}?session=${encodeURIComponent(s.session)}&key=${key}`);
    return console.log(`OK. Google opened a session and sent a ${t.headers.get('content-type')} tile (${(await t.arrayBuffer()).byteLength} bytes).`);
  }
  const url = b === 'maptiler' ? `https://api.maptiler.com/maps/${c.ground === 'real' ? 'hybrid' : 'streets'}-v4/style.json?key=${key}`
    : b === 'protomaps' ? `https://api.protomaps.com/tiles/v4.json?key=${key}`
    : b === 'openfreemap' ? 'https://tiles.openfreemap.org/planet'
    : b === 'pmtiles' ? c.url
    : c.custom.url.replace('{z}/{x}/{y}', hqTile(12)).replace(/\{(z|x|y)\}/g, '0');
  const r = await get(url, b === 'pmtiles' ? { headers: { Range: 'bytes=0-126' } } : {});
  if (b === 'pmtiles' && r.status !== 206) { await r.body?.cancel(); throw new Error('the file host does not support range requests, which PMTiles needs'); }
  await r.body?.cancel();
  console.log(`OK. ${P.BASEMAPS[b].label} answered ${r.status}.`);
}

if (cmd === 'list') {
  for (const [id, b] of Object.entries(P.BASEMAPS)) {
    const has = P.missing({ ...config, basemap: id }) === null;
    console.log(`${id === config.basemap ? '>' : ' '} ${id.padEnd(17)} ${b.label.padEnd(30)} ${b.needs ? (has ? 'ready' : `needs ${b.needs === 'key' ? `key ${b.key}` : b.needs}`) : 'no key needed'}`);
  }
  console.log(`\nGround: ${config.ground}. ${P.missing(config) ?? 'Ready.'}`);
} else if (cmd === 'use') {
  if (!Object.hasOwn(P.BASEMAPS, args[0] ?? '')) die(`Unknown basemap. One of: ${Object.keys(P.BASEMAPS).join(', ')}`);
  save({ ...config, basemap: args[0], ground: P.BASEMAPS[args[0]].ground ?? 'city' });
} else if (cmd === 'key') {
  if (!P.KEY_NAMES.includes(args[0])) die(`Which key? One of: ${P.KEY_NAMES.join(', ')}`);
  if (args.length > 1) die('Do not put the key on the command line (it stays in the shell history). Run it without the key and paste when asked.');
  const k = await askHidden(`Paste the ${args[0]} key: `);
  if (!P.KEY_RE.test(k)) die('That does not look like a key. Nothing was saved.');
  save({ ...config, keys: { ...config.keys, [args[0]]: k } });
} else if (cmd === 'ground') {
  if (args[0] !== 'real' && args[0] !== 'city') die('ground real | ground city');
  save({ ...config, ground: args[0] });
} else if (cmd === 'url') {
  if (!P.cleanUrl(args[0])) die('That needs to be an https address.');
  save({ ...config, url: args[0] });
} else if (cmd === 'custom') {
  const [kind, url, ...hosts] = args;
  if ((kind !== 'style' && kind !== 'raster') || !P.cleanUrl(url)) die('custom style|raster https://… [extra host …]');
  const bad = hosts.find((h) => !P.cleanHost(h));
  if (bad) die(`Not an https host: ${bad}`);
  save({ ...config, basemap: 'custom', custom: { kind, url, hosts } });
} else if (cmd === 'test') {
  try { await test(config); } catch (e) { die(`Refused or unreachable: ${e.message}${e.cause?.code ? ` (${e.cause.code})` : ''}`); }
} else die('Commands: list, use, key, ground, url, custom, test');
