// node --test dashboard-v5/src/logic/machine-live.test.mjs — the renderer mixin for hq.machineLive. A fake component, a fake bridge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { machineLiveLogic, mlvInit } from './machine-live.js';

const SAMPLE = { at: '2026-12-06T11:58:00', availMB: 2600, commitPct: 70, totalMB: 16384, uptimeHrs: 300, rebootPending: true, gpuTempC: 61 };
function comp(read) {
  const c = Object.create(machineLiveLogic);
  c.state = {}; c.hq = read ? { machineLive: { read } } : null;
  c.setState = (p) => { c.state = { ...c.state, ...p }; };
  return c;
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('no bridge: nothing is asked, nothing throws', async () => {
  const c = comp(null);
  assert.equal(c.mlvCan(), false);
  assert.equal(await c.mlvLoad(false), false);
  assert.deepEqual(c.mlvState(), mlvInit());
});

test('ensure reads once per arrival, deferred; rearm lets the next arrival read again', async () => {
  const calls = [];
  const c = comp(async (f) => { calls.push(f); return { ok: true, sample: SAMPLE }; });
  c.mlvEnsure(); c.mlvEnsure();
  assert.equal(calls.length, 0, 'deferred: no read while rendering');
  await tick();
  assert.deepEqual(calls, [false]);
  assert.equal(c.mlvState().sample.availMB, 2600);
  assert.equal(c.mlvState().loaded, true);
  c.mlvEnsure(); await tick();
  assert.equal(calls.length, 1);
  c.mlvRearm(); c.mlvEnsure(); await tick();
  assert.equal(calls.length, 2);
});

test('a finished Re-examine forces one read', async () => {
  const calls = [];
  const c = comp(async (f) => { calls.push(f); return { ok: true, sample: SAMPLE }; });
  c.mlvWatch(false); c.mlvWatch(true); await tick();
  assert.equal(calls.length, 0);
  c.mlvWatch(false); await tick();
  assert.deepEqual(calls, [true]);
});

test('a failed read keeps the last sample and says why', async () => {
  let n = 0;
  const c = comp(async () => (n++ === 0 ? { ok: true, sample: SAMPLE } : { error: 'the live probe timed out' }));
  await c.mlvLoad(false);
  assert.equal(await c.mlvLoad(true), false);
  assert.equal(c.mlvState().error, 'the live probe timed out');
  assert.equal(c.mlvState().sample.availMB, 2600);
  const t = comp(async () => { throw new Error('boom'); });
  await t.mlvLoad(false);
  assert.equal(t.mlvState().error, 'boom');
  assert.equal(t.mlvState().sample, null);
  assert.equal(t.mlvState().busy, false);
});

test('only one read runs at a time', async () => {
  let release, calls = 0;
  const gate = new Promise((r) => { release = r; });
  const c = comp(async () => { calls++; await gate; return { ok: true, sample: SAMPLE }; });
  const a = c.mlvLoad(false), b = c.mlvLoad(false);
  release();
  assert.equal(await b, false);
  await a;
  assert.equal(calls, 1);
});
