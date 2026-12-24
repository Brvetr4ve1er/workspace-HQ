// Live wire, the receiver (CONTRACT "Live wire"): Claude Code's hooks tell the app what each session is doing, and a
// permission prompt can be answered from the app. browser-bridge.js has already run its loopback Host check before
// handleRoute sees a request. The rules live in live-wire-core.js; this file has the key, the held answers and the clock.
//
//   setDeps({ dataDir, now?, log?, projects? })   projects() → [{id, name, path}]; setDeps(null) turns it off
//   handleRoute(req, res, { url, send }) → boolean (true once it has answered, or will)
//     POST /live/event  X-HQ-Live   → 200 {ok} | 400 | 401 | 403 | 413 | 429 | 503
//     POST /live/ask    X-HQ-Live   → held → 200 {decision:'allow'|'deny'|null}, same refusals
//     any request with Origin or Sec-Fetch-Site → 403: only tools/live-wire-send.mjs calls this, never a browser
//   ensureKey() → the hooks key | null            crew() → { rev, wired, sessions }
//   waitForChange(since, ms, signal?) → Promise<crew>      live() → main side list for the sessions board
//   onChange(fn) → unsubscribe                     askOf(ref) → { ref, tool, input, project, session } | null
//   answer(ref, 'allow'|'deny') → boolean (false when it is not waiting any more)          stop()
//
// The key: data/.hooks-key (64 hex, created once with mode 0600, gitignored). It can send events and nothing else.
// `answer` is for main only and must sit behind the native dialog: no route here calls it.
// Nothing about a session is written to disk or logged: not its id, folder, command or tool input.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const core = require('./live-wire-core');
const { sameSecret } = require('./bridge-pair');

const KEY_RE = /^[0-9a-f]{64}$/;
const HOUR = 3600e3;
const MAX_EVENT = 16 * 1024;
const MAX_ASK = 256 * 1024;
const CAP = 20000;             // events and asks together, an hour
const MAX_HELD = 20;
const MAX_WAIT = 60e3;
const PROJECTS_FOR = 10e3;     // how long one projects() answer is reused
// the last four are for tests
const DEFAULTS = { now: Date.now, log: () => {}, projects: () => [], holdMs: 9 * 60e3, coalesceMs: 150, tickMs: 15e3, cap: CAP };

let deps = null;
let state = core.emptyState();
let held = new Map();          // ask ref → { input, send, timer }
let hits = [];
let wired = false;
let projectsSeen = null;       // { at, list }
let published = { rev: '0', wired: false, sessions: [] };
let signature = '';
let prefix = '0', count = 0;
let pending = null, tick = null;
const listeners = new Set();

function reset() {
  for (const ref of [...held.keys()]) respond(ref, null);
  clearTimeout(pending); clearInterval(tick);
  pending = tick = null;
  state = core.emptyState(crypto.randomBytes(16).toString('hex'));
  hits = []; wired = false; projectsSeen = null;
  prefix = crypto.randomBytes(6).toString('hex'); count = 0;   // a page that still holds the last run's rev must see a change
}

function setDeps(d) {
  reset();
  deps = d && d.dataDir ? { ...DEFAULTS, ...d } : null;
  if (deps) {
    if (!ensureKey()) deps.log('[live-wire] the hooks key is unreadable');
    tick = setInterval(() => { publish(); }, deps.tickMs);   // time alone changes things: quiet, helpers gone, dropped
    tick.unref();
  }
  signature = '';
  publish();
}

function stop() {
  deps = null;
  reset();
  signature = '';
  publish();   // releases every waitForChange
  listeners.clear();
}

const keyFile = () => path.join(deps.dataDir, '.hooks-key');
// Created once; a damaged file is never silently replaced (the installed hooks would stop working unseen).
function ensureKey() {
  if (!deps) return null;
  const read = () => { const k = fs.readFileSync(keyFile(), 'utf8').trim(); return KEY_RE.test(k) ? k : null; };
  try { return read(); } catch (e) { if (e.code !== 'ENOENT') return null; }
  const k = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(deps.dataDir, { recursive: true });
    fs.writeFileSync(keyFile(), k + '\n', { flag: 'wx', mode: 0o600 });
    return k;
  } catch (e) {
    if (e.code === 'EEXIST') { try { return read(); } catch { return null; } }
    return null;
  }
}

// ---- what a page may see, and its rev ------------------------------------------------------------------------------
// lastAt moves at every event: it counts as a change once a minute, and the order of the rows never does.
function sign(sessions) {
  const rows = sessions.map((s) => JSON.stringify({ ...s, lastAt: s.lastAt.slice(0, 16) })).sort();
  return `${wired}|${rows.join('|')}`;
}

function publish() {
  clearTimeout(pending); pending = null;
  const now = deps ? deps.now() : 0;
  state = core.prune(state, now);
  syncHeld();
  const sessions = core.crew(state, { now });
  const next = sign(sessions);
  const changed = next !== signature;
  if (changed) { signature = next; count++; }
  published = { rev: `${prefix}-${count}`, wired, sessions };
  if (changed) for (const fn of [...listeners]) { try { fn(); } catch { /* a listener's own trouble */ } }
  return published;
}

function changedSoon() {
  if (pending) return;
  pending = setTimeout(publish, deps.coalesceMs);
  pending.unref();
}

const crew = () => publish();
const live = () => (deps ? core.live(state, deps.now()) : []);

function onChange(fn) {
  const own = () => fn();   // its own identity: the same function subscribed twice unsubscribes once
  listeners.add(own);
  return () => { listeners.delete(own); };
}

// Compares with the last published rev, not the state: a page that asks again at once still gets coalesced answers.
function waitForChange(since, ms, signal) {
  if (typeof since !== 'string' || since !== published.rev || (signal && signal.aborted)) return Promise.resolve(published);
  return new Promise((resolve) => {
    const finish = (value) => { off(); clearTimeout(timer); if (signal) signal.removeEventListener('abort', gone); resolve(value); };
    const gone = () => finish(published);
    const off = onChange(() => finish(published));
    const timer = setTimeout(() => finish(publish()), Math.min(Math.max(Number(ms) || 0, 0), MAX_WAIT));
    timer.unref();
    if (signal) signal.addEventListener('abort', gone);
  });
}

// ---- held asks -----------------------------------------------------------------------------------------------------
function respond(ref, decision) {
  const h = held.get(ref);
  if (!h) return;
  held.delete(ref);
  clearTimeout(h.timer);
  try { h.send(200, { decision }); } catch { /* the caller is gone */ }
}

// An ask the state no longer has (overtaken, its session ended or dropped) gets its "no opinion" now.
function syncHeld() {
  for (const ref of [...held.keys()]) {
    const a = core.findAsk(state, ref);
    if (!a || !a.held) respond(ref, null);
  }
}

function askOf(ref) {
  const h = held.get(ref);
  const a = h && core.findAsk(state, ref);
  return a ? { ref: a.ref, tool: a.tool, input: h.input, project: a.project, session: a.session } : null;
}

function answer(ref, decision) {
  if (!deps || (decision !== 'allow' && decision !== 'deny')) return false;
  if (!held.has(ref) || !core.findAsk(state, ref)) return false;
  respond(ref, decision);
  state = core.closeAsk(state, ref, deps.now(), decision);
  changedSoon();
  return true;
}

// ---- the routes ----------------------------------------------------------------------------------------------------
function underCap() {
  const t = deps.now();
  while (hits.length && t - hits[0] >= HOUR) hits.shift();
  if (hits.length >= deps.cap) return false;
  hits.push(t);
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

function projectOf(cwd) {
  const t = deps.now();
  if (!projectsSeen || t - projectsSeen.at >= PROJECTS_FOR) {
    let list = [];
    try { list = deps.projects(); } catch { /* no scan yet */ }
    projectsSeen = { at: t, list };
  }
  return core.projectFor(cwd, projectsSeen.list);
}

function take(ev, extra = {}) {
  wired = true;
  state = core.reduce(state, { ...ev, ...(ev.cwd ? { project: projectOf(ev.cwd) } : {}), ...extra }, deps.now());
  syncHeld();
  changedSoon();
}

function takeAsk(ev, input, res, send) {
  const ref = crypto.randomBytes(6).toString('hex');
  const mayHold = held.size < MAX_HELD && !core.isQuestion(ev.tool);
  take(ev, { ask: ref, held: mayHold });
  const a = core.findAsk(state, ref);
  if (!a || !a.held) return send(200, { decision: null });
  const drop = (how) => {
    if (!held.has(ref)) return;
    respond(ref, null);
    state = core.closeAsk(state, ref, deps.now(), how);
    changedSoon();
  };
  const timer = setTimeout(() => drop('expired'), deps.holdMs);
  timer.unref();
  held.set(ref, { input, send, timer });
  res.on('close', () => drop('gone'));   // after a normal answer the ask is no longer held: nothing left to drop
  if (res.destroyed) drop('gone');
}

function handleRoute(req, res, { url, send }) {
  if (!url.startsWith('/live/')) return false;
  const refuse = (code, error) => { send(code, { ok: false, error }); req.resume(); return true; };
  if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) return refuse(403, 'not for a browser');
  const ask = url === '/live/ask';
  if (!(ask || url === '/live/event') || req.method !== 'POST') return refuse(404, 'not found');
  if (!deps) return refuse(503, 'not ready');
  const key = ensureKey();
  if (!key) return refuse(503, 'the hooks key is unreadable');
  const given = req.headers['x-hq-live'];
  if (typeof given !== 'string' || !sameSecret(given, key)) return refuse(401, 'bad key');
  readBody(req, ask ? MAX_ASK : MAX_EVENT, (err, body) => {
    if (err) return send(err === 'too big' ? 413 : 400, { ok: false, error: err });
    if (!deps) return send(503, { ok: false, error: 'not ready' });
    if (!underCap()) return send(429, { ok: false, error: 'too many requests' });
    const ev = core.cleanEvent(body);
    if (!ev || ask !== (ev.event === 'PermissionRequest')) return send(400, { ok: false, error: 'bad event' });
    if (!ask) { take(ev); return send(200, { ok: true }); }
    if (!ev.tool || typeof body.input !== 'object') return send(400, { ok: false, error: 'bad event' });
    takeAsk(ev, body.input, res, send);
  });
  return true;
}

module.exports = { setDeps, handleRoute, ensureKey, crew, waitForChange, live, onChange, askOf, answer, stop };
