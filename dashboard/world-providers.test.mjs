// MAPS HQ map providers (CONTRACT "data/world/providers.json"). Invented keys only.
//   node --test dashboard/world-providers.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { toFootprints, boxAround } from '../tools/world-buildings.mjs';

const require = createRequire(import.meta.url);
const P = require('./world-providers.js');
const routes = require('./world-routes.js');
const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'world-providers.mjs');
const KEY = 'invented-google-key-1', OTHER = 'invented-maptiler-key-2';
const cfg = (x) => P.cleanConfig({ v: 1, ...x });

test('config: unknown values fall back, bad keys and addresses are dropped', () => {
  assert.deepEqual(P.cleanConfig(null), { v: 1, basemap: 'openfreemap', ground: 'city', keys: {} });
  const c = cfg({ basemap: 'constructor', ground: 'x', keys: { google: 'has space; x', nope: KEY }, url: 'http://evil.example/a.pmtiles' });
  assert.deepEqual(c, { v: 1, basemap: 'openfreemap', ground: 'city', keys: {} });
  assert.equal(cfg({ basemap: 'google-hybrid' }).ground, 'real');
  assert.equal(cfg({ basemap: 'google-hybrid', ground: 'city' }).ground, 'city');
});

test('addresses cannot add anything to the CSP', () => {
  for (const u of ["https://a.example; script-src *", 'https://a.example/ x', 'javascript:alert(1)', 'https://u:p@a.example/', 'http://a.example/', "https://a.example/'x'"]) assert.equal(P.cleanUrl(u), null, u);
  assert.ok(P.cleanUrl('https://a.example/{z}/{x}/{y}.png'));
  const csp = P.cspFor(cfg({ basemap: 'custom', custom: { kind: 'raster', url: 'https://a.example/{z}/{x}/{y}.png', hosts: ['https://b.example/any/path', '*', 'https://c.example; x'] } }));
  assert.match(csp, /connect-src 'self' https:\/\/a\.example https:\/\/b\.example;/);
  assert.ok(!csp.includes('*') && !csp.includes('c.example'));
});

test('the page may only talk to the host of the basemap in use, and scripts stay the app\'s own', () => {
  const csp = P.cspFor(cfg({ basemap: 'google-satellite', keys: { google: KEY } }));
  assert.match(csp, /connect-src 'self' https:\/\/tile\.googleapis\.com;/);
  assert.match(csp, /script-src 'self';/);
  assert.ok(!csp.includes('openfreemap'));
  assert.match(P.cspFor(cfg({ basemap: 'google-satellite' })), /connect-src 'self';/);
  assert.match(P.cspFor(cfg({ basemap: 'none' })), /connect-src 'self';/);
});

test('Google 3D: only then may the bundled decoder compile, and the ground is always the real one', () => {
  const c = cfg({ basemap: 'google-3d', ground: 'city', keys: { google: KEY } });
  assert.equal(c.ground, 'real');
  assert.match(P.cspFor(c), /script-src 'self' 'wasm-unsafe-eval';/);
  assert.match(P.cspFor(c), /connect-src 'self' https:\/\/tile\.googleapis\.com;/);
  assert.match(P.cspFor(cfg({ basemap: 'google-3d' })), /script-src 'self';/);
});

test('only the key in use leaves', () => {
  const v = P.clientView(cfg({ basemap: 'google-hybrid', keys: { google: KEY, maptiler: OTHER } }));
  assert.equal(v.key, KEY);
  assert.ok(!JSON.stringify(v).includes(OTHER));
  const none = P.clientView(cfg({ basemap: 'openfreemap', keys: { google: KEY } }));
  assert.ok(!JSON.stringify(none).includes(KEY));
  assert.match(P.clientView(cfg({ basemap: 'google-hybrid' })).missing, /needs a key/);
});

test('every basemap has a plug on the map side, and the other way round', () => {
  const src = fs.readFileSync(new URL('../maps-hq/src/providers/basemaps.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('const PLUGS'), src.indexOf('export const BASEMAP_IDS'));
  const ids = [...block.matchAll(/^ {2}'?([a-z0-9-]+)'?:/gm)].map((m) => m[1]).sort();
  assert.deepEqual(ids, Object.keys(P.BASEMAPS).sort());
});

function tmp() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wprov-')); fs.mkdirSync(path.join(d, 'world')); return d; }

test('routes: providers and buildings need the key; a damaged file is said; the CSP follows the file', async () => {
  const dataDir = tmp(), dist = path.join(dataDir, 'dist');
  fs.mkdirSync(dist); fs.writeFileSync(path.join(dist, 'index.html'), 'x');
  routes.setDeps({ dataDir, worldRoot: dist, openAt: () => true });
  const server = http.createServer((req, res) => routes.handleRoute(req, res, { url: req.url.split('?')[0], send: (c, o) => { res.writeHead(c); res.end(JSON.stringify(o)); } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const get = (p, key) => fetch(`http://127.0.0.1:${server.address().port}${p}`, { headers: key ? { 'x-hq-world': key } : {} });
  try {
    const key = routes.ensureKey();
    P.writeConfig(dataDir, cfg({ basemap: 'google-hybrid', keys: { google: KEY, maptiler: OTHER } }));
    for (const p of ['/world/providers', '/world/buildings']) assert.equal((await get(p)).status, 401, p);
    const body = await (await get('/world/providers', key)).json();
    assert.equal(body.provider.key, KEY);
    assert.equal(body.error, undefined);
    const page = await get('/world/');
    assert.match(page.headers.get('content-security-policy'), /tile\.googleapis\.com/);
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin');
    assert.equal((await get('/world/buildings', key)).status, 404);
    fs.writeFileSync(path.join(dataDir, 'world', 'buildings.geojson'), '{"type":"FeatureCollection","features":[]}');
    assert.deepEqual((await (await get('/world/buildings', key)).json()).features, []);
    fs.writeFileSync(path.join(dataDir, 'world', 'providers.json'), '{oops');
    const bad = await (await get('/world/providers', key)).json();
    assert.equal(bad.provider.basemap, 'openfreemap');
    assert.match(bad.error, /damaged/);
  } finally { server.close(); }
});

test('the tool: key from stdin only and never printed; use switches; a damaged file is not overwritten', () => {
  const dataDir = tmp(), f = path.join(dataDir, 'world', 'providers.json');
  const run = (args, input = '') => spawnSync(process.execPath, [TOOL, ...args], { env: { ...process.env, HQ_DATA_DIR: dataDir }, input, encoding: 'utf8' });
  assert.equal(run(['key', 'google', KEY]).status, 1);
  assert.ok(!fs.existsSync(f));
  const k = run(['key', 'google'], KEY + '\n');
  assert.equal(k.status, 0, k.stderr);
  assert.ok(!(k.stdout + k.stderr).includes(KEY));
  assert.match(run(['use', 'google-hybrid']).stdout, /ground: real\. Ready/);
  const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual([saved.basemap, saved.keys.google], ['google-hybrid', KEY]);
  assert.ok(!run([]).stdout.includes(KEY));
  assert.equal(run(['use', 'bing']).status, 1);
  fs.writeFileSync(f, '{oops');
  assert.equal(run(['use', 'none']).status, 1);
  assert.equal(fs.readFileSync(f, 'utf8'), '{oops');
});

test('buildings: known heights are kept, guesses are marked, multipolygons split', () => {
  const ring = [[4, 36], [4.0002, 36], [4.0002, 36.0002], [4, 36.0002], [4, 36]];
  assert.deepEqual(toFootprints({ geometry: { type: 'Polygon', coordinates: [ring] }, properties: { height: 12 } })[0].properties, { h: 12, est: false });
  assert.deepEqual(toFootprints({ geometry: { type: 'Polygon', coordinates: [ring] }, properties: { num_floors: 5 } })[0].properties, { h: 16, est: false });
  const m = toFootprints({ geometry: { type: 'MultiPolygon', coordinates: [[ring], [ring]] }, properties: {} });
  assert.equal(m.length, 2);
  assert.equal(m[0].properties.est, true);
  assert.deepEqual(toFootprints({ geometry: { type: 'Point', coordinates: [4, 36] } }), []);
  const [w, s, e, n] = boxAround(4, 36, 1);
  assert.ok(w < 4 && e > 4 && s < 36 && n > 36);
});
