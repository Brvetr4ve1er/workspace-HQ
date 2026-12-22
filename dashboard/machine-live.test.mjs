// node --test dashboard/machine-live.test.mjs
// hq:machine-live:read — the cheap live probe. The PowerShell call is an injected fake: no process starts, no window opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ML = require('./machine-live.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'machine-live-'));
const wire = (o = {}) => JSON.stringify({ availMB: 2649, commitPct: 74, totalMB: 15791, uptimeHrs: 291.9, rebootPending: true, gpuTempC: 52.9, ...o });
const clock = (start = Date.parse('2026-12-06T10:00:00Z')) => { const c = { t: start, now: () => c.t, adv(ms) { c.t += ms; } }; return c; };

test('parseProbe keeps only the seven numbers and booleans, and refuses an answer without memory', () => {
  const s = ML.parseProbe(wire({ extra: 'C:\\Users\\someone\\secret', topProcess: 'app-a' }), Date.parse('2026-12-06T10:00:00Z'));
  assert.deepEqual(Object.keys(s).sort(), ['at', 'availMB', 'commitPct', 'gpuTempC', 'rebootPending', 'totalMB', 'uptimeHrs']);
  assert.equal(s.at, '2026-12-06T10:00:00.000Z');
  assert.equal(s.availMB, 2649);
  assert.equal(s.gpuTempC, 52.9);
  assert.equal(ML.parseProbe('not json'), null);
  assert.equal(ML.parseProbe(''), null);
  assert.equal(ML.parseProbe(wire({ availMB: null })), null);
  assert.equal(ML.parseProbe(wire({ availMB: -5 })), null);
  assert.equal(ML.parseProbe('[1,2]'), null);
  const bare = ML.parseProbe(JSON.stringify({ availMB: 900 }));
  assert.equal(bare.commitPct, null);
  assert.equal(bare.rebootPending, null);
  assert.equal(bare.gpuTempC, null);
});

test('memoryCritical: under 1 GB available or commit over 90 %', () => {
  assert.equal(ML.memoryCritical({ availMB: 900, commitPct: 50 }), true);
  assert.equal(ML.memoryCritical({ availMB: 5000, commitPct: 91 }), true);
  assert.equal(ML.memoryCritical({ availMB: 5000, commitPct: 90 }), false);
  assert.equal(ML.memoryCritical({ availMB: 1024, commitPct: null }), false);
  assert.equal(ML.memoryCritical(null), false);
});

test('read probes once, reuses the answer for 60 s, and force probes again', async () => {
  const c = clock(); let calls = 0;
  const live = ML.create({ run: async () => { calls++; return { stdout: wire({ availMB: 3000 + calls }) }; }, now: c.now });
  const a = await live.read();
  assert.equal(a.ok, true); assert.equal(a.fresh, true); assert.equal(calls, 1);
  c.adv(30000);
  const b = await live.read();
  assert.equal(b.fresh, false); assert.equal(calls, 1); assert.equal(b.sample.availMB, 3001);
  c.adv(31000);
  assert.equal((await live.read()).sample.availMB, 3002);
  assert.equal((await live.read({ force: true })).sample.availMB, 3003);
  assert.equal(calls, 3);
});

test('two reads at the same moment share one probe', async () => {
  let calls = 0, release;
  const gate = new Promise((r) => { release = r; });
  const live = ML.create({ run: async () => { calls++; await gate; return { stdout: wire() }; } });
  const p1 = live.read(), p2 = live.read();
  release();
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(calls, 1);
  assert.equal(a.sample.availMB, b.sample.availMB);
});

test('a failed probe says so and keeps the last good reading visible', async () => {
  const c = clock(); let mode = 'ok';
  const live = ML.create({ run: async () => (mode === 'ok' ? { stdout: wire() } : mode === 'throw' ? Promise.reject(new Error('boom')) : mode === 'bad' ? { stdout: 'junk' } : { error: 'the live probe timed out' }), now: c.now });
  const first = await live.read();
  assert.equal(first.ok, true);
  c.adv(120000);
  for (const m of ['err', 'throw', 'bad']) {
    mode = m;
    const r = await live.read({ force: true });
    assert.equal(typeof r.error, 'string', m);
    assert.equal(r.sample.availMB, 2649, m);
  }
  const empty = ML.create({ run: async () => ({ error: 'x' }) });
  const r = await empty.read();
  assert.equal(r.error, 'x');
  assert.equal(r.sample, undefined);
});

test('the last four readings are kept, newest first, and written to data/machine-live.json (the only writer)', async () => {
  const dir = tmp(); const c = clock(); let n = 0;
  const live = ML.create({ dataDir: dir, run: async () => ({ stdout: wire({ availMB: 1000 + ++n }) }), now: c.now });
  for (let i = 0; i < 6; i++) { await live.read({ force: true }); c.adv(1000); }
  assert.deepEqual(live.recent().map((s) => s.availMB), [1006, 1005, 1004, 1003]);
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'machine-live.json'), 'utf8'));
  assert.equal(j.v, 1);
  assert.deepEqual(j.samples.map((s) => s.availMB), [1003, 1004, 1005, 1006]);
  assert.equal(fs.existsSync(path.join(dir, 'machine-live.json.tmp')), false);
  // a restart restores them
  const again = ML.create({ dataDir: dir, run: async () => ({ error: 'x' }) });
  assert.deepEqual(again.recent().map((s) => s.availMB), [1006, 1005, 1004, 1003]);
  // a damaged file starts empty, never throws
  fs.writeFileSync(path.join(dir, 'machine-live.json'), '{oops');
  assert.deepEqual(ML.create({ dataDir: dir, run: async () => ({ error: 'x' }) }).recent(), []);
});

test('the IPC handler answers the main window only, and force comes from the argument', async () => {
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  let calls = 0;
  const win = { id: 'main' };
  const api = ML.init({ ipcMain, getWin: () => win, dataDir: tmp(), run: async () => { calls++; return { stdout: wire() }; }, gate: (e, g) => e.sender === 'main' && g() === win });
  assert.ok(handlers.has('hq:machine-live:read'));
  const h = handlers.get('hq:machine-live:read');
  assert.match((await h({ sender: 'cast' })).error, /Not allowed/);
  assert.equal(calls, 0);
  assert.equal((await h({ sender: 'main' })).ok, true);
  assert.equal((await h({ sender: 'main' }, {})).fresh, false);
  assert.equal((await h({ sender: 'main' }, { force: true })).fresh, true);
  assert.equal(calls, 2);
  assert.equal(typeof api.start, 'function');
});

test('the 15-minute tick runs while the window is visible, and not once it has been hidden for over 10 minutes', async () => {
  const c = clock(); let calls = 0; let visible = true;
  const win = { isDestroyed: () => false, isVisible: () => visible, isMinimized: () => false };
  let tickFn = null; const timers = [];
  const api = ML.init({ getWin: () => win, run: async () => { calls++; return { stdout: wire() }; }, now: c.now,
    setIntervalFn: (fn) => { tickFn = fn; timers.push('i'); return { unref() {} }; }, setTimeoutFn: () => ({ unref() {} }), clearIntervalFn: () => {} });
  api.start(); api.start();
  assert.equal(timers.length, 1, 'start is idempotent');
  c.adv(ML.EVERY_MS); tickFn();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 1);
  visible = false;
  c.adv(ML.EVERY_MS); tickFn();                       // hidden since the last visible check: 15 minutes ago
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 1, 'hidden for over 10 minutes: no probe');
  visible = true;
  c.adv(ML.EVERY_MS); tickFn();
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2);
});

test('the probe script is one call with no folder sizing and no window', () => {
  assert.doesNotMatch(ML.SCRIPT, /robocopy|Get-ChildItem|Measure-Object|Win32_StartupCommand/);
  assert.match(ML.SCRIPT, /PerfOS_Memory/);
  assert.match(ML.SCRIPT, /nvidia-smi/);
  assert.match(ML.SCRIPT, /RebootPending/);
});
