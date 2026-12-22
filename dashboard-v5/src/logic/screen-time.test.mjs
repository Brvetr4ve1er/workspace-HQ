// node --test dashboard-v5/src/logic/screen-time.test.mjs   (invented timestamps only; dates are built in local time so no timezone shifts a label)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenTime, liveSentAt, LIVE_MS, DARK_MS } from './screen-time.mjs';

const at = (d, h = 12, m = 0) => new Date(2026, 2, d, h, m, 0).getTime();   // 2026-03-<d> local
const NOW = at(10, 14);
const min = (n) => n * 60000;
const block = (o = {}) => ({ captured: true, updated: new Date(NOW - min(5)).toISOString(), lastSignalAt: new Date(NOW - min(5)).toISOString(), firstEventAt: new Date(at(8, 9)).toISOString(), ...o });

test('a fresh block says the real window and, only while it is live, what is open now', () => {
  const live = { domain: 'a.example', ts: NOW - min(20), focus_ms: min(18) };   // sent 2 minutes ago
  const v = screenTime({ browser: block(), browserNow: live, now: NOW });
  assert.equal(v.dark, false);
  assert.equal(v.windowLabel, 'Mar 8 - Mar 10');
  assert.equal(v.liveDomain, 'a.example');
  assert.equal(v.railSub, 'browser focus \u00b7 Mar 8 - Mar 10 \u00b7 now: a.example');
});

test('a live tab sent more than 10 minutes ago is not "now"', () => {
  const old = { domain: 'a.example', ts: NOW - min(60), focus_ms: min(40) };   // sent 20 minutes ago
  const v = screenTime({ browser: block(), browserNow: old, now: NOW });
  assert.equal(v.liveDomain, '');
  assert.ok(!v.railSub.includes('now:'));
  assert.equal(screenTime({ browser: block(), browserNow: { domain: 'a.example', ts: NOW - LIVE_MS, focus_ms: 0 }, now: NOW }).liveDomain, 'a.example', 'the edge is still live');
});

test('older than a day: "No browser data since <date>", no "now:", and no window claim', () => {
  const stale = block({ updated: new Date(at(6, 9)).toISOString(), lastSignalAt: new Date(at(6, 9)).toISOString(), firstEventAt: new Date(at(4, 9)).toISOString() });
  const v = screenTime({ browser: stale, browserNow: { domain: 'a.example', ts: at(6, 9), focus_ms: 0 }, now: NOW });
  assert.equal(v.dark, true);
  assert.equal(v.sinceLabel, 'Mar 6');
  assert.equal(v.liveDomain, '');
  assert.equal(v.railSub, 'No browser data since Mar 6');
  assert.equal(screenTime({ browser: stale, now: NOW - (at(10, 14) - at(6, 9)) + DARK_MS - 1000 }).dark, false, 'just under a day is not dark');
});

test('a live tab sent after the scan wakes a dark block (the extension is back)', () => {
  const stale = block({ updated: new Date(at(6, 9)).toISOString(), lastSignalAt: new Date(at(6, 9)).toISOString() });
  const v = screenTime({ browser: stale, browserNow: { domain: 'b.example', ts: NOW - min(5), focus_ms: min(3) }, now: NOW });
  assert.equal(v.dark, false);
  assert.equal(v.liveDomain, 'b.example');
});

test('a scan from before lastSignalAt falls back to updated, and to "last 3 days" with no timestamps', () => {
  const old = { captured: true, updated: new Date(NOW - min(30)).toISOString() };
  const v = screenTime({ browser: old, now: NOW });
  assert.equal(v.dark, false);
  assert.equal(v.windowLabel, 'last 3 days');
  assert.equal(v.railSub, 'browser focus \u00b7 last 3 days');
  assert.equal(screenTime({ browser: { captured: true }, now: NOW }).dark, false, 'no known sign of life: we cannot say, so the old wording stays');
  assert.equal(screenTime({ browser: { by_domain: [] }, now: NOW }).captured, true, 'a block with no flag counts as captured (older scans)');
});

test('not captured: the setup nudge, never "no data since"', () => {
  assert.equal(screenTime({ browser: { captured: false, lastSignalAt: null }, now: NOW }).railSub, 'connect the browser extension');
  assert.equal(screenTime({ browser: null, now: NOW }).railSub, 'connect the browser extension');
});

test('a single-day window is one date; a future stamp is clamped to now', () => {
  const one = block({ firstEventAt: new Date(at(10, 8)).toISOString() });
  assert.equal(screenTime({ browser: one, now: NOW }).windowLabel, 'Mar 10');
  const future = block({ updated: new Date(NOW + min(500)).toISOString(), lastSignalAt: new Date(NOW + min(500)).toISOString() });
  assert.equal(screenTime({ browser: future, now: NOW }).lastSignalMs, NOW);
});

test('liveSentAt is the start plus focus_ms, null without a usable ts', () => {
  assert.equal(liveSentAt({ ts: 1000, focus_ms: 500 }), 1500);
  assert.equal(liveSentAt({ ts: 1000 }), 1000);
  assert.equal(liveSentAt(null), null);
  assert.equal(liveSentAt({ ts: 'x' }), null);
});
