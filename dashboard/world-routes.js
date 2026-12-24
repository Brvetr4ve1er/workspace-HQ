// MAPS HQ on the local bridge (CONTRACT "Local bridge routes — the map (/world/*)"). browser-bridge.js has already
// run its loopback Host check before handleRoute sees a request; this module never sets CORS headers, so only a page
// served from this same origin (the map itself) can read an answer.
//
//   setDeps({ dataDir, worldRoot, openAt, live?, confirm?, act?, mark?, now?, log? })   main.js passes them; worldRoot = maps-hq/dist
//     live = live-wire.js · confirm = live-confirm.js create() · act = world-act.js create().act · mark() = one 'maps-hq' act
//   handleRoute(req, res, { url, send }) → boolean (true once it has answered)
//     GET  /world/ and /world/<file>   the built map (static, no data in it; no key needed)
//     GET  /world/state                → 200 {ok, world} | 401 bad key | 429 | 503
//     GET  /world/providers            → 200 {ok, provider, error?} (the basemap in use and its key; world-providers.js)
//     GET  /world/buildings            → 200 GeoJSON of the real buildings around HQ | 404 not fetched yet
//     POST /world/open {target}        → 200 {ok, note?} | 400 | 401 | 403 cross-site | 404 unknown target | 413 | 429 | 503
//     GET  /world/crew?since=<rev>     → 200 {ok, crew}: a long poll, at once when the rev differs, else within 25 s
//     POST /world/answer {ask, answer} → 200 {ok, result:'approved'|'denied'|'left'} | 404 overtaken | 409 | 422 | 503
//     POST /world/act {verb, ref|id}   → 200 {ok, line} | an error in words (world-act.js)
//   worldUrl() → 'http://127.0.0.1:<port>/world/#k=<key>'   the address the owner opens once and keeps
//
// The key: data/.world-key (64 hex, created once with mode 0600, gitignored). The page reads it from the URL
// fragment (never sent to a server), keeps it in its own storage and sends it as X-HQ-World. A process that can
// read data/ can read every file the map is built from anyway, so the key guards against other web pages, not
// against local code. /world/open only opens the app's own window at a route; it never runs, writes or sends. For the same
// reason an 'approve' that arrives here approves nothing: it only makes the app ask the owner in a native dialog.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { projectWorld } = require('./world-project');
const { findRow } = require('./world-act');
const { sameSecret } = require('./bridge-pair');
const assist = require('./assist-bridge-routes');
const providers = require('./world-providers');

const PORT = 47821;
const KEY_RE = /^[0-9a-f]{64}$/;
const ID_RE = /^[\w.-]{1,80}$/;
const REF_RE = /^[0-9a-f]{12}$/;
const REV_RE = /^[\w.:-]{1,64}$/;
const MAX_BODY = 4 * 1024;
const HOUR = 3600e3;
const CAPS = { state: 600, open: 60, providers: 120, buildings: 120, crew: 3600 * 8, answer: 60, act: 60 };   // per hour; the page polls the state once a minute, and the crew at most once in 1.1 s for each of POLLS_MAX windows
const POLL_MS = 25e3;
const POLLS_MAX = 8;   // held at once: a few map windows, never a pile of forgotten ones
const STATIC_MAX = 16 * 1024 * 1024;
const BUILDINGS_MAX = 48 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', // the bundled Draco decoder for Google's 3D tiles
};
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
let deps = null;
const noHits = () => Object.fromEntries(Object.keys(CAPS).map((k) => [k, []]));
let hits = noHits();
let polls = 0;

function setDeps(d) {
  deps = d && d.dataDir ? { now: Date.now, log: () => {}, ...d } : null;
  hits = noHits();
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

const keyFile = () => path.join(deps.dataDir, '.world-key');
// Created once; a damaged file is never silently replaced (the owner's saved address would stop working unseen).
function ensureKey() {
  const f = keyFile();
  try {
    const k = fs.readFileSync(f, 'utf8').trim();
    return KEY_RE.test(k) ? k : null;
  } catch (e) {
    if (e.code !== 'ENOENT') return null;
  }
  const k = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(deps.dataDir, { recursive: true });
    fs.writeFileSync(f, k + '\n', { flag: 'wx', mode: 0o600 });
    return k;
  } catch (e) {
    if (e.code === 'EEXIST') { try { const k2 = fs.readFileSync(f, 'utf8').trim(); return KEY_RE.test(k2) ? k2 : null; } catch { return null; } }
    return null;
  }
}

function worldUrl() {
  if (!deps) return null;
  const k = ensureKey();
  return k ? `http://127.0.0.1:${PORT}/world/#k=${k}` : null;
}

function underCap(kind) {
  const t = deps.now();
  hits[kind] = hits[kind].filter((x) => t - x < HOUR);
  if (hits[kind].length >= CAPS[kind]) return false;
  hits[kind].push(t);
  return true;
}

function readBody(req, max, cb) {
  const chunks = []; let size = 0, over = false, done = false;
  const finish = (err, obj) => { if (!done) { done = true; cb(err, obj); } };
  req.on('data', (c) => { size += c.length; if (size > max) { over = true; chunks.length = 0; return; } if (!over) chunks.push(c); });
  req.on('end', () => {
    if (over) return finish('too big');
    try { finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { finish('bad json'); }
  });
  req.on('error', () => finish('read error'));
}

// A browser always sends Sec-Fetch-Site; a page on another site gets 'cross-site'. The key already stops a blind
// cross-site POST (a custom header forces a preflight this server never answers), this is the second lock.
function crossSite(req) {
  const s = req.headers['sec-fetch-site'];
  if (s && s !== 'same-origin' && s !== 'none') return true;
  const o = req.headers.origin;
  if (!o) return false;
  return !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):47821$/.test(String(o));
}

// ---- static: the built map ---------------------------------------------------------------------------------------
function serveStatic(req, res, url, send) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { send(404, { ok: false, error: 'not found' }); return; }
  const root = deps.worldRoot;
  if (!root) { send(503, { ok: false, error: 'the map is not built (npm run build in maps-hq)' }); return; }
  let rel;
  try { rel = decodeURIComponent(url.slice('/world'.length)); } catch { send(400, { ok: false, error: 'bad path' }); return; }
  if (rel === '' ) { res.writeHead(301, { Location: '/world/' }); res.end(); return; }
  if (rel === '/') rel = '/index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p.startsWith('.') || p.includes('\\') || p.includes('\0'))) { send(404, { ok: false, error: 'not found' }); return; }
  const ext = path.extname(parts[parts.length - 1]).toLowerCase();
  if (!TYPES[ext]) { send(404, { ok: false, error: 'not found' }); return; }
  let realRoot, file;
  try {
    realRoot = fs.realpathSync(root);
    file = fs.realpathSync(path.join(realRoot, ...parts));
  } catch { send(404, { ok: false, error: 'not found' }); return; }
  if (file !== realRoot && !file.startsWith(realRoot + path.sep)) { send(404, { ok: false, error: 'not found' }); return; }
  let st;
  try { st = fs.statSync(file); } catch { send(404, { ok: false, error: 'not found' }); return; }
  if (!st.isFile() || st.size > STATIC_MAX) { send(404, { ok: false, error: 'not found' }); return; }
  const headers = {
    'Content-Type': TYPES[ext], 'Content-Length': st.size, 'X-Content-Type-Options': 'nosniff',
    // a tile host sees this origin and never a path: a key limited to this address needs to see it. On every file,
    // not only the page: MapLibre asks for tiles from its worker, and a worker follows its own script's policy
    'Referrer-Policy': 'strict-origin', 'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
  };
  if (ext === '.html') { headers['Content-Security-Policy'] = providers.cspFor(providers.readConfig(deps.dataDir).config); headers['X-Frame-Options'] = 'DENY'; }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

// ---- data ----------------------------------------------------------------------------------------------------------
function stateAnswer() {
  const d = deps.dataDir;
  const latest = readJson(path.join(d, 'latest.json'));
  if (!isObj(latest)) return { status: 200, body: { ok: true, world: null, reason: 'no scan yet' } };
  const world = projectWorld({
    latest,
    brief: readJson(path.join(d, 'brief.json')),
    delivery: readJson(path.join(d, 'delivery.json')),
    pins: readJson(path.join(d, 'world', 'pins.json')),
    now: deps.now(),
  });
  return { status: 200, body: { ok: true, world } };
}

function providersAnswer() {
  const { config, error } = providers.readConfig(deps.dataDir);
  return { status: 200, body: { ok: true, provider: providers.clientView(config), ...(error ? { error } : {}) } };
}

// Written by tools/world-buildings.mjs. Public map data, but where it is centred says where HQ is: same key as the rest.
function sendBuildings(res, send) {
  const file = path.join(deps.dataDir, 'world', 'buildings.geojson');
  let st;
  try { st = fs.statSync(file); } catch { send(404, { ok: false, error: 'no buildings yet (node tools/world-buildings.mjs)' }); return; }
  if (!st.isFile() || st.size > BUILDINGS_MAX) { send(503, { ok: false, error: 'the buildings file is too big: fetch a smaller area' }); return; }
  res.writeHead(200, { 'Content-Type': 'application/geo+json', 'Content-Length': st.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(file).pipe(res);
}

// target = {kind:'brief', ref} | {kind:'project', id} | {kind:'quest', id}
//  → { route, note? } | null. Every route is one the app's own nav already takes; nothing is looked up from the body
//    except to find it again in main's own files.
function routeFor(target) {
  if (!isObj(target)) return null;
  if (target.kind === 'brief') {
    const item = findRow(deps.dataDir, target.ref);   // a Money or Security row is never found
    return item ? assist.routeOf(item.action) : null;
  }
  if ((target.kind === 'project' || target.kind === 'quest') && typeof target.id === 'string' && ID_RE.test(target.id)) {
    const latest = readJson(path.join(deps.dataDir, 'latest.json'));
    if (!isObj(latest)) return null;
    if (target.kind === 'project') {
      const p = (Array.isArray(latest.projects) ? latest.projects : []).find((x) => isObj(x) && x.id === target.id);
      return p ? { route: { tab: 'projects', projectId: p.id } } : null;
    }
    const q = (Array.isArray(latest.quests) ? latest.quests : []).find((x) => isObj(x) && x.id === target.id);
    if (!q) return null;
    return { route: { tab: 'tasks' } };
  }
  return null;
}

function openAnswer(body) {
  const target = routeFor(isObj(body) ? body.target : null);
  if (!target) return { status: 404, body: { ok: false, error: 'not on the map any more' } };
  let opened;
  try { opened = deps.openAt(target.route); } catch { opened = false; }
  if (opened === false) return { status: 503, body: { ok: false, error: 'the app window is not available' } };
  return { status: 200, body: { ok: true, ...(target.note ? { note: target.note } : {}) } };
}

// ---- the live wire -------------------------------------------------------------------------------------------------
const no = (status, error) => ({ status, body: { ok: false, error } });

// undefined = no `since`, null = one that is not a rev. The bridge hands us the path without its query, so read req.url.
function sinceOf(req) {
  const q = String(req.url || '').split('?')[1];
  const v = q ? new URLSearchParams(q).get('since') : null;
  return v === null || v === '' ? undefined : REV_RE.test(v) ? v : null;
}

function crewAnswer(req, res, send) {
  const since = sinceOf(req);
  if (since === null) { send(400, { ok: false, error: 'bad since' }); return; }
  const live = deps.live;
  const crew = live ? live.crew() : { rev: '0', wired: false, sessions: [] };
  if (!live || since === undefined || since !== String(crew.rev)) { send(200, { ok: true, crew }); return; }
  if (polls >= POLLS_MAX) { send(429, { ok: false, error: 'too many maps are waiting' }); return; }
  polls++;
  const ac = new AbortController();
  let over = false;
  const release = () => { if (over) return false; over = true; polls--; return true; };
  res.on('close', () => { if (release()) ac.abort(); });   // the page went away: let the wait go too
  Promise.resolve().then(() => live.waitForChange(since, POLL_MS, ac.signal)).then(
    (c) => { if (release()) send(200, { ok: true, crew: c || live.crew() }); },
    () => { if (release()) send(503, { ok: false, error: 'the live wire stopped' }); },
  );
}

// What was asked, as one string: the dialog's answer counts only for the very ask it showed.
const askPrint = (a) => (isObj(a) ? JSON.stringify([a.ref, a.session, a.project, a.tool, a.input]) : '');

async function answerAnswer(body) {
  const { live, confirm, mark } = deps;
  if (!isObj(body) || typeof body.ask !== 'string' || !REF_RE.test(body.ask) || (body.answer !== 'approve' && body.answer !== 'deny')) return no(400, 'bad answer');
  if (!live) return no(503, 'the live wire is off');
  const gone = no(404, 'not waiting any more');
  const ask = live.askOf(body.ask);
  if (!ask) return gone;
  const give = (decision, result) => {
    if (live.answer(body.ask, decision) !== true) return gone;
    try { if (mark) mark(); } catch { /* a usage mark is a bonus */ }
    return { status: 200, body: { ok: true, result } };
  };
  if (body.answer === 'deny') return give('deny', 'denied');
  if (!confirm) return no(503, 'the app cannot ask you right now');
  const print = askPrint(ask);
  const same = () => askPrint(live.askOf(body.ask)) === print;
  const said = await confirm.approve({ ask: JSON.parse(JSON.stringify(ask)), stillOpen: same });
  if (said === 'busy') return no(409, 'another question is already open on your PC');
  if (said === 'too-long') return no(422, 'too long to show in full: answer it in its terminal');
  if (said === 'gone' || !same()) return gone;
  if (said === 'approve') return give('allow', 'approved');
  if (said === 'deny') return give('deny', 'denied');
  return { status: 200, body: { ok: true, result: 'left' } };
}

const POSTS = {
  '/world/open': { cap: 'open', run: openAnswer },
  '/world/answer': { cap: 'answer', run: answerAnswer },
  '/world/act': { cap: 'act', run: (body) => (deps.act ? deps.act(body) : no(503, 'not ready')) },
};

function handleRoute(req, res, { url, send }) {
  if (url !== '/world' && !url.startsWith('/world/')) return false;
  if (!deps) { send(503, { ok: false, error: 'not ready' }); req.resume(); return true; }
  const READS = { '/world/state': 'state', '/world/providers': 'providers', '/world/buildings': 'buildings', '/world/crew': 'crew' };
  const read = Object.hasOwn(READS, url) ? READS[url] : null;
  const post = Object.hasOwn(POSTS, url) ? POSTS[url] : null;
  if (!read && !post) { req.resume(); serveStatic(req, res, url, send); return true; }

  const key = ensureKey();
  const given = req.headers['x-hq-world'];
  if (!key) { send(503, { ok: false, error: 'the map key is unreadable' }); req.resume(); return true; }
  if (typeof given !== 'string' || !sameSecret(given, key)) { send(401, { ok: false, error: 'bad key' }); req.resume(); return true; }

  if (read) {
    if (req.method !== 'GET') { send(404, { ok: false, error: 'not found' }); req.resume(); return true; }
    req.resume();
    if (read === 'crew' && crossSite(req)) { send(403, { ok: false, error: 'cross-site' }); return true; }
    if (!underCap(read)) { send(429, { ok: false, error: 'too many requests' }); return true; }
    if (read === 'buildings') { sendBuildings(res, send); return true; }
    if (read === 'crew') { try { crewAnswer(req, res, send); } catch { send(503, { ok: false, error: 'the live wire is unreadable' }); } return true; }
    let r;
    try { r = read === 'state' ? stateAnswer() : providersAnswer(); } catch (e) { r = { status: 503, body: { ok: false, error: 'the map data is unreadable' } }; }
    send(r.status, r.body);
    return true;
  }
  if (req.method !== 'POST') { send(404, { ok: false, error: 'not found' }); req.resume(); return true; }
  if (crossSite(req)) { send(403, { ok: false, error: 'cross-site' }); req.resume(); return true; }
  readBody(req, MAX_BODY, (err, body) => {
    if (err) return send(err === 'too big' ? 413 : 400, { ok: false, error: err });
    if (!underCap(post.cap)) return send(429, { ok: false, error: 'too many requests' });
    Promise.resolve().then(() => post.run(body)).catch(() => no(503, 'the map data is unreadable')).then((r) => send(r.status, r.body));
  });
  return true;
}

module.exports = { setDeps, handleRoute, worldUrl, ensureKey, routeFor, CAPS, PORT, POLLS_MAX, _polls: () => polls };
