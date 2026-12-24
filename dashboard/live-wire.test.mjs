// Live wire on the local bridge (CONTRACT "Live wire"), through the REAL startBridge on a free port, and with the REAL
// relay tools/live-wire-send.mjs as Claude Code would run it. Invented sessions and a temp data folder only.
//   node --test dashboard/live-wire.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startBridge } = require('./browser-bridge.js');
const wire = require('./live-wire.js');
const RELAY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'live-wire-send.mjs');
const PROJECTS = [{ id: 'lamp', name: 'Lamp Shop', path: 'C:\\Work\\Lamp' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  for (let i = 0; i < 400; i++) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error('never: ' + what);
}
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

let bridge = null, dir = null;
async function setup(extra = {}) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-wire-'));
  const port = await freePort();
  wire.setDeps({ dataDir: dir, projects: () => PROJECTS, ...extra });
  bridge = startBridge({ dataDir: dir, port });
  for (let i = 0; i < 100; i++) { try { await call(port, 'GET', '/health'); break; } catch { await sleep(10); } }
  return { port, key: wire.ensureKey() };
}
afterEach(() => { wire.stop(); bridge?.stop(); bridge = null; if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; });

function open(port, method, p, { headers = {}, body } = {}) {
  let req;
  const done = new Promise((resolve, reject) => {
    req = http.request({ host: '127.0.0.1', port, method, path: p, headers, agent: false }, (res) => {
      let out = ''; res.on('data', (c) => { out += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(out); } catch { /* not json */ } resolve({ status: res.statusCode, json }); });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
  return { req, done };
}
const call = (...a) => open(...a).done;
const ev = (event, f = {}) => ({ event, session: 'sess-1', cwd: 'c:/work/lamp/src', ...f });
const post = (s, body, headers = {}) => call(s.port, 'POST', '/live/event', { headers: { 'X-HQ-Live': s.key, ...headers }, body });
const ask = (s, f = {}) => open(s.port, 'POST', '/live/ask', { headers: { 'X-HQ-Live': s.key }, body: ev('PermissionRequest', { tool: 'Bash', ih: 'a'.repeat(16), input: { command: 'echo hi' }, ...f }) });
const shownAsk = () => wire.crew().sessions.find((x) => x.ask)?.ask;

test('the key: made at start, 64 hex, mode 0600; a damaged file is never replaced and answers 503', async () => {
  const s = await setup();
  const f = path.join(dir, '.hooks-key');
  assert.match(fs.readFileSync(f, 'utf8'), /^[0-9a-f]{64}\n$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  assert.equal(wire.ensureKey(), s.key);
  fs.writeFileSync(f, 'damaged');
  assert.equal(wire.ensureKey(), null);
  assert.equal((await post(s, ev('Stop'))).status, 503);
  assert.equal(fs.readFileSync(f, 'utf8'), 'damaged');
});

test('events: refusals', async () => {
  const s = await setup();
  assert.equal((await post(s, ev('Stop'), { 'X-HQ-Live': 'f'.repeat(64) })).status, 401);
  assert.equal((await call(s.port, 'POST', '/live/event', { body: ev('Stop') })).status, 401);
  for (const h of [{ Origin: `http://127.0.0.1:${s.port}` }, { Origin: 'chrome-extension://abc' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'same-origin' }, { 'Sec-Fetch-Site': 'none' }]) {
    assert.equal((await post(s, ev('Stop'), h)).status, 403, JSON.stringify(h));
    assert.equal((await call(s.port, 'POST', '/live/ask', { headers: { 'X-HQ-Live': s.key, ...h }, body: ev('PermissionRequest', { tool: 'Bash', input: {} }) })).status, 403);
  }
  assert.equal((await post(s, ev('Stop'), { Host: 'evil.example' })).status, 403);
  assert.equal((await call(s.port, 'GET', '/live/event', { headers: { 'X-HQ-Live': s.key } })).status, 404);
  assert.equal((await call(s.port, 'POST', '/live/other', { headers: { 'X-HQ-Live': s.key }, body: {} })).status, 404);
  for (const bad of ['{', '[]', 'null', '', {}, ev('Nope'), { event: 'Stop' }, ev('PermissionRequest', { tool: 'Bash' })]) assert.equal((await post(s, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await post(s, ev('Stop', { pad: 'x'.repeat(16 * 1024) }))).status, 413);
  for (const bad of [{ tool: undefined }, { input: 'x' }, { input: undefined }, { event: 'Stop' }]) assert.equal((await ask(s, bad).done).status, 400, JSON.stringify(bad));
  assert.equal((await ask(s, { input: { x: 'x'.repeat(256 * 1024) } }).done).status, 413);
  assert.deepEqual([wire.crew().wired, wire.crew().sessions], [false, []]);
  wire.setDeps(null);
  assert.equal((await post(s, ev('Stop'))).status, 503);
});

test('the hourly cap is shared by events and asks, and frees again', async () => {
  let t = Date.parse('2026-12-24T10:00:00Z');
  const s = await setup({ cap: 2, now: () => t });
  assert.equal((await post(s, ev('UserPromptSubmit'))).status, 200);
  assert.equal((await post(s, ev('Stop'))).status, 200);
  assert.equal((await post(s, ev('Stop'))).status, 429);
  assert.equal((await ask(s).done).status, 429);
  t += 3600e3;
  assert.equal((await post(s, ev('Stop'))).status, 200);
});

test('events reach the crew with the project, and nothing private or on disk', async () => {
  const s = await setup();
  const lines = [], real = console.log; console.log = (...a) => lines.push(a.join(' '));
  try { assert.deepEqual((await post(s, ev('PreToolUse', { tool: 'Read', hint: 'test' }))).json, { ok: true }); } finally { console.log = real; }
  const c = wire.crew();
  assert.equal(c.wired, true);
  assert.equal(c.sessions.length, 1);
  assert.deepEqual([c.sessions[0].projectId, c.sessions[0].project, c.sessions[0].doing], ['lamp', 'Lamp Shop', 'testing']);
  assert.ok(!/sess-1|work/i.test(JSON.stringify(c)));
  assert.equal(wire.live()[0].sessionId, 'sess-1');
  assert.deepEqual(fs.readdirSync(dir), ['.hooks-key']);
  assert.deepEqual(lines, []);
});

test('a throwing projects() leaves the project empty', async () => {
  const s = await setup({ projects: () => { throw new Error('no scan'); } });
  assert.equal((await post(s, ev('Stop'))).status, 200);
  assert.deepEqual([wire.crew().sessions[0].projectId, wire.crew().sessions[0].project], [null, '']);
});

for (const [decision, after] of [['allow', 'running'], ['deny', 'thinking']]) {
  test(`a held ask answered ${decision}`, async () => {
    const s = await setup();
    const a = ask(s, { input: { command: 'echo hi', n: [1] } });
    const { ref, tool } = await until(shownAsk, 'ask');
    assert.equal(tool, 'Bash');
    assert.deepEqual(wire.askOf(ref), { ref, tool: 'Bash', input: { command: 'echo hi', n: [1] }, project: 'Lamp Shop', session: wire.crew().sessions[0].ref });
    assert.equal(wire.crew().sessions[0].doing, 'waiting');
    assert.equal(wire.answer(ref, 'approve'), false);
    assert.equal(wire.answer('0'.repeat(12), 'allow'), false);
    assert.equal(wire.answer(ref, decision), true);
    assert.deepEqual(await a.done, { status: 200, json: { decision } });
    assert.equal(wire.answer(ref, decision), false);
    assert.equal(wire.askOf(ref), null);
    assert.equal(wire.crew().sessions[0].doing, after);
  });
}

test('an overtaken ask answers null: finished tool, Stop, new prompt, the end', async () => {
  const s = await setup();
  for (const [e, f] of [['PostToolUse', { tool: 'Bash', ih: 'a'.repeat(16) }], ['Stop', {}], ['UserPromptSubmit', {}], ['SessionEnd', {}]]) {
    const a = ask(s);
    const { ref } = await until(shownAsk, e);
    await post(s, ev(e, f));
    assert.deepEqual((await a.done).json, { decision: null }, e);
    assert.equal(wire.answer(ref, 'allow'), false);
  }
  // and an ask that arrives just after the end is not held at all
  assert.deepEqual((await ask(s).done).json, { decision: null });
  assert.deepEqual(wire.crew().sessions, []);
});

test('the caller going away drops the ask', async () => {
  const s = await setup();
  const a = ask(s); a.done.catch(() => {});
  const { ref } = await until(shownAsk, 'ask');
  a.req.destroy();
  await until(() => !shownAsk(), 'dropped');
  assert.equal(wire.askOf(ref), null);
  assert.equal(wire.answer(ref, 'allow'), false);
  assert.equal(wire.crew().sessions[0].doing, 'running');
});

test('after the hold time the answer is null; the session is still waiting in its terminal', async () => {
  const s = await setup({ holdMs: 80 });
  const a = ask(s);
  const { ref } = await until(shownAsk, 'ask');
  assert.deepEqual((await a.done).json, { decision: null });
  assert.equal(wire.answer(ref, 'allow'), false);
  assert.equal(wire.crew().sessions[0].doing, 'waiting');
  assert.equal('ask' in wire.crew().sessions[0], false);
});

test('questions go back to the terminal at once', async () => {
  const s = await setup();
  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
    assert.deepEqual(await ask(s, { tool }).done, { status: 200, json: { decision: null } });
    assert.equal(wire.crew().sessions[0].doing, 'question');
    assert.equal(shownAsk(), undefined);
  }
});

test('at most 20 asks are held; stop() lets them all go', async () => {
  const s = await setup();
  const all = [];
  for (let i = 0; i < 20; i++) all.push(ask(s, { session: `s-${i}` }));
  await until(() => wire.crew().sessions.filter((x) => x.ask).length === 20, '20 held');
  assert.deepEqual((await ask(s, { session: 's-21' }).done).json, { decision: null });
  assert.equal(wire.live().filter((x) => x.asking).length, 21);
  wire.stop();
  for (const a of all) assert.deepEqual((await a.done).json, { decision: null });
});

test('rev: a string, new after a restart, moved only by what is visible, bursts coalesced', async () => {
  const s = await setup();
  const first = wire.crew().rev;
  assert.equal(typeof first, 'string');
  assert.equal(wire.crew().rev, first);
  let n = 0;
  const off = wire.onChange(() => n++);
  await Promise.all(['Read', 'Edit', 'Bash', 'Read'].map((tool, i) => post(s, ev('PreToolUse', { tool, session: `b-${i}` }))));
  assert.equal(n, 0);
  await until(() => n, 'a change');
  await sleep(250);
  assert.equal(n, 1);
  const { rev } = wire.crew();
  await post(s, ev('PreToolUse', { tool: 'Grep', session: 'b-0' }));   // still reading
  await sleep(250);
  assert.equal(wire.crew().rev, rev);
  off();
  await post(s, ev('Stop', { session: 'b-0' }));
  assert.notEqual(wire.crew().rev, rev);
  assert.equal(n, 1);
  wire.setDeps({ dataDir: dir });
  assert.notEqual(wire.crew().rev.split('-')[0], first.split('-')[0]);
});

test('waitForChange: at once when behind, on a change, after the time, or when aborted', async () => {
  const s = await setup();
  const { rev } = wire.crew();
  assert.equal((await wire.waitForChange(null, 5000)).rev, rev);
  assert.equal((await wire.waitForChange('old-9', 5000)).rev, rev);
  const w = wire.waitForChange(rev, 5000);
  await post(s, ev('UserPromptSubmit'));
  const got = await w;
  assert.notEqual(got.rev, rev);
  assert.equal(got.sessions[0].doing, 'thinking');
  const keep = setTimeout(() => {}, 5000);
  assert.equal((await wire.waitForChange(got.rev, 40)).rev, got.rev);
  const c = new AbortController(), aborted = wire.waitForChange(got.rev, 5000, c.signal);
  c.abort();
  assert.equal((await aborted).rev, got.rev);
  const stopped = wire.waitForChange(got.rev, 5000);
  wire.stop();
  assert.deepEqual((await stopped).sessions, []);
  clearTimeout(keep);
});

test('time alone changes the crew', async () => {
  let t = Date.parse('2026-12-24T10:00:00Z');
  const s = await setup({ now: () => t, tickMs: 20 });
  await post(s, ev('UserPromptSubmit'));
  const { rev } = wire.crew();
  t += 31 * 60e3;
  assert.equal((await wire.waitForChange(rev, 2000)).sessions[0].doing, 'quiet');
});

// ---- the real relay --------------------------------------------------------------------------------------------------
function relay(port, args, hook, env = {}) {
  const e = { ...process.env, HQ_DATA_DIR: dir, HQ_LIVE_PORT: String(port), ...env };
  if (!('CLAUDE_CODE_ENTRYPOINT' in env)) delete e.CLAUDE_CODE_ENTRYPOINT;
  const p = spawn(process.execPath, [RELAY, ...args], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { err += c; });
  p.stdin.on('error', () => {});   // the sdk case leaves before reading
  p.stdin.end(JSON.stringify(hook));
  return { p, done: new Promise((r) => p.on('close', (code) => r({ code, out, err }))) };
}
const HOOK = { hook_event_name: 'PermissionRequest', session_id: 'sess-r', cwd: 'C:\\Work\\Lamp', tool_name: 'Bash', tool_input: { command: 'npm test' }, prompt: 'private' };

test('relay: allow, deny and overtaken print exactly what Claude Code reads', async () => {
  const s = await setup();
  let r = relay(s.port, ['--wait'], HOOK);
  let a = await until(shownAsk, 'ask from the relay');
  assert.deepEqual(wire.askOf(a.ref).input, { command: 'npm test' });
  wire.answer(a.ref, 'allow');
  assert.deepEqual(await r.done, { code: 0, err: '', out: '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}' });
  assert.equal(wire.crew().sessions[0].doing, 'testing');
  r = relay(s.port, ['--wait'], HOOK);
  a = await until(shownAsk, 'second ask');
  wire.answer(a.ref, 'deny');
  assert.deepEqual(await r.done, { code: 0, err: '', out: '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"The owner said no in WorkspaceHQ."}}}' });
  // answered in the terminal: the finished tool closes it, through the relay's own ih
  r = relay(s.port, ['--wait'], HOOK);
  await until(shownAsk, 'third ask');
  assert.deepEqual(await relay(s.port, [], { ...HOOK, hook_event_name: 'PostToolUse', tool_response: 'private' }).done, { code: 0, out: '', err: '' });
  assert.deepEqual(await r.done, { code: 0, out: '', err: '' });
  assert.equal(wire.crew().sessions[0].doing, 'thinking');
});

test('relay: killed while it waits, the ask goes', async () => {
  const s = await setup();
  const r = relay(s.port, ['--wait'], HOOK);
  await until(shownAsk, 'ask');
  r.p.kill('SIGKILL');
  await r.done;
  await until(() => !shownAsk(), 'dropped');
});

test('relay: silent and exit 0 when the app is closed, for an sdk run, and with a damaged key', async () => {
  const s = await setup();
  const silent = { code: 0, out: '', err: '' };
  assert.deepEqual(await relay(s.port, ['--wait'], HOOK, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).done, silent);
  assert.equal(wire.crew().wired, false);
  const closed = await freePort();
  assert.deepEqual(await relay(closed, ['--wait'], HOOK).done, silent);
  assert.deepEqual(await relay(closed, [], { ...HOOK, hook_event_name: 'Stop' }).done, silent);
  fs.writeFileSync(path.join(dir, '.hooks-key'), 'damaged');
  assert.deepEqual(await relay(s.port, ['--wait'], HOOK).done, silent);
});
