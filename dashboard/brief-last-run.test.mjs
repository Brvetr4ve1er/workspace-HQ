// node --test dashboard/brief-last-run.test.mjs   (invented records only)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_RUN_FN, readLastRun, QUIET_MS } from './brief-last-run.mjs';
import { computeBrief, RULES } from './brief-core.mjs';
import { WORDING } from './brief-project.mjs';

const NOW = Date.parse('2026-03-10T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const step = (name, status) => ({ name, optional: false, status, startedAt: null, endedAt: null, exit: null, seconds: null, timeoutSeconds: 60 });
const rec = (o = {}) => ({ v: 1, by: 'nightly', startedAt: iso(NOW - 3600e3), updatedAt: iso(NOW - 3600e3), endedAt: null, state: 'running', end: false, steps: [step('s1', 'ok'), step('s2', 'running'), step('s3', 'pending')], ...o });
const fire = (lastRun, now = NOW) => LAST_RUN_FN['scan-unfinished']({ lastRun, now });

test('a failed run says it did not finish, with counts and no step names', () => {
  const it = fire(rec({ state: 'failed', end: true, endedAt: iso(NOW - 3000e3), steps: [step('alpha', 'ok'), step('beta', 'failed'), step('gamma', 'pending'), step('delta', 'pending')] }));
  assert.equal(it.severity, 'med');
  assert.equal(it.text, 'The last nightly scan did not finish (2 steps did not run)');
  assert.equal(it.key, 'scan-unfinished:' + iso(NOW - 3600e3));
  assert.deepEqual(it.action, { kind: 'scan' });
  for (const k of ['text', 'why', 'age']) assert.ok(!/alpha|beta|gamma|delta/.test(it[k]), k + ' carries no step name');
});

test('a run started by the app says "the last scan"', () => {
  assert.match(fire(rec({ by: 'app', state: 'failed', end: true })).text, /^The last scan did not finish/);
});

test('a running record that went quiet for 45 minutes or more is a dead run; a fresh one is not', () => {
  assert.ok(fire(rec({ updatedAt: iso(NOW - QUIET_MS) })));
  assert.equal(fire(rec({ updatedAt: iso(NOW - QUIET_MS + 60e3) })), null);
  assert.match(fire(rec({ updatedAt: iso(NOW - 2 * 3600e3) })).why, /went quiet for 120 minutes/);
});

test('a finished run, a running one that is plainly alive, a missing or damaged file: silent', () => {
  assert.equal(fire(rec({ state: 'done', end: true })), null);
  assert.equal(fire(rec({ updatedAt: iso(NOW - 60e3) })), null);
  assert.equal(fire(null), null);
  assert.equal(fire({ v: 2 }), null);
  assert.equal(fire('x'), null);
  assert.equal(fire(rec({ startedAt: 'nope' })), null);
  assert.equal(fire(rec({ state: 'weird' })), null);
});

test('a record from the future (clock change) is not called dead', () => {
  assert.equal(fire(rec({ updatedAt: iso(NOW + 3600e3) })), null);
});

test('readLastRun keeps counts only', () => {
  const v = readLastRun(rec({ steps: [step('a', 'ok'), step('b', 'timeout'), step('c', 'pending')] }));
  assert.deepEqual(Object.keys(v).sort(), ['by', 'end', 'failed', 'notRun', 'startedAt', 'state', 'total', 'updatedAt']);
  assert.equal(v.failed, 1);
  assert.equal(v.notRun, 1);
});

test('it is a rule of the Brief: right after scan-stale in RULES, worded for the tray, and computeBrief shows it', () => {
  assert.equal(RULES[RULES.indexOf('scan-stale') + 1], 'scan-unfinished');
  assert.ok(Object.hasOwn(WORDING, 'scan-unfinished'));
  const b = computeBrief({ scan: { scan: { date: iso(NOW - 3600e3) }, projects: [], quests: [] }, liveScan: { state: 'done', endedAt: iso(NOW - 3600e3), code: 0 }, pc: null, lastRun: rec({ state: 'failed', end: true }) }, { now: new Date(NOW) });
  assert.ok(b.items.some((i) => i.rule === 'scan-unfinished'));
});
