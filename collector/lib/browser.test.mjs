import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBrowser } from './browser.mjs';

const projects = [
  { id: 'crucix', name: 'Crucix', path: 'C:/Users/x/Documents/Crucix', dev_cmd: 'npm run dev' },
  { id: 'alliance-travel', name: 'alliance travel', path: 'alliance travel', dev_cmd: 'python -m http.server 5500 --directory site' },
];

test('empty / missing activity yields an uncaptured block', () => {
  assert.equal(buildBrowser(null, projects).captured, false);
  assert.equal(buildBrowser({ events: [] }, projects).captured, false);
});

test('aggregates focus by domain, sorted desc and deterministic on ties', () => {
  const activity = { updated: 'T', events: [
    { domain: 'github.com', host: 'github.com', path: '/u/crucix', ts: 3, focus_ms: 1000, title: 'newer' },
    { domain: 'github.com', host: 'github.com', path: '/u/crucix', ts: 1, focus_ms: 500, title: 'older' },
    { domain: 'news.ycombinator.com', host: 'news.ycombinator.com', ts: 2, focus_ms: 1500 },
  ] };
  const b = buildBrowser(activity, projects);
  assert.equal(b.captured, true);
  // github.com (1500) ties news.ycombinator.com (1500) -> alphabetical tiebreak
  assert.equal(b.by_domain[0].domain, 'github.com');
  const gh = b.by_domain.find((d) => d.domain === 'github.com');
  assert.equal(gh.focus_ms, 1500);
  assert.equal(gh.visits, 2);
  assert.equal(gh.title, 'newer'); // most recent ts wins
  assert.equal(b.totals.visits, 3);
  assert.equal(b.totals.focus_ms, 3000);
});

test('correlates github path + localhost port to projects', () => {
  const activity = { updated: 'T', events: [
    { domain: 'github.com', host: 'github.com', path: '/user/crucix', ts: 5, focus_ms: 2000 },
    { domain: 'localhost', host: 'localhost:5500', port: '5500', ts: 6, focus_ms: 3000 },
    { domain: 'example.com', host: 'example.com', ts: 7, focus_ms: 100 },
  ] };
  const b = buildBrowser(activity, projects);
  const cx = b.by_project.find((p) => p.project_id === 'crucix');
  const at = b.by_project.find((p) => p.project_id === 'alliance-travel');
  assert.ok(cx && cx.focus_ms === 2000, 'crucix matched via github repo slug');
  assert.ok(at && at.focus_ms === 3000, 'alliance-travel matched via dev_cmd port 5500');
  // example.com correlates to nothing
  assert.equal(b.by_project.reduce((s, p) => s + p.focus_ms, 0), 5000);
});

test('explicit browser_domains wins over slug/localhost heuristics', () => {
  const projs = [
    { id: 'etoile', name: 'etoile', path: 'etoile', dev_cmd: 'npm run dev', browser_domains: ['supabase.com', 'app.tambo.co'] },
    { id: 'other', name: 'other', path: 'other', dev_cmd: 'http.server 5500' },
  ];
  const activity = { updated: 'T', events: [
    { domain: 'supabase.com', host: 'supabase.com', path: '/dashboard/project/abc', ts: 1, focus_ms: 1000 },
    { domain: 'tambo.co', host: 'app.tambo.co', path: '/', ts: 2, focus_ms: 2000 },   // subdomain match
    { domain: 'unrelated.com', host: 'unrelated.com', ts: 3, focus_ms: 500 },
  ] };
  const b = buildBrowser(activity, projs);
  const et = b.by_project.find((p) => p.project_id === 'etoile');
  assert.ok(et && et.focus_ms === 3000, 'both configured domains map to etoile');
  assert.equal(b.by_project.length, 1, 'unrelated.com maps to nothing');
});

test('current prefers the live session and tags its project', () => {
  const activity = {
    updated: 'T',
    live: { domain: 'localhost', host: 'localhost:5500', port: '5500', title: 'dev', ts: 9, focus_ms: 4000 },
    events: [{ domain: 'github.com', host: 'github.com', path: '/user/crucix', ts: 1, focus_ms: 10 }],
  };
  const b = buildBrowser(activity, projects);
  assert.equal(b.current.live, true);
  assert.equal(b.current.host, 'localhost:5500');
  assert.equal(b.current.project_id, 'alliance-travel');
});

// ---- batch 12 dish 5: freshness. The clock is passed in (opts.now), never read.
const T0 = Date.parse('2026-03-10T12:00:00Z');
const min = (n) => n * 60000;

test('without a clock nothing is nulled, and lastSignalAt / firstEventAt are still recorded', () => {
  const activity = { updated: '2026-03-10T11:00:00.000Z', live: { domain: 'localhost', host: 'localhost:5500', port: '5500', ts: T0 - min(300), focus_ms: 10 },
    events: [{ domain: 'a.example', host: 'a.example', ts: T0 - min(500), focus_ms: 1 }, { domain: 'b.example', host: 'b.example', ts: T0 - min(400), focus_ms: 1 }] };
  const b = buildBrowser(activity, projects);
  assert.equal(b.current.live, true, 'old behaviour kept when no clock is given');
  assert.equal(b.lastSignalAt, '2026-03-10T11:00:00.000Z', 'updated is the newest sign of life here');
  assert.equal(b.firstEventAt, new Date(T0 - min(500)).toISOString());
});

test('current is null when the newest sign of life is more than 10 minutes old', () => {
  const activity = { updated: new Date(T0 - min(11)).toISOString(), live: { domain: 'localhost', host: 'localhost:5500', port: '5500', ts: T0 - min(11), focus_ms: 10 },
    events: [{ domain: 'a.example', host: 'a.example', ts: T0 - min(12), focus_ms: 1 }] };
  const b = buildBrowser(activity, projects, { now: T0 });
  assert.equal(b.current, null);
  assert.equal(b.captured, true);
  assert.equal(b.totals.visits, 1, 'totals keep their meaning');
  assert.equal(b.lastSignalAt, new Date(T0 - min(11)).toISOString());
});

test('a sign of life 9 minutes old is still live; 10 minutes exactly is the edge and stays live', () => {
  const mk = (age) => ({ updated: new Date(T0 - min(age)).toISOString(), live: { domain: 'localhost', host: 'localhost:5500', port: '5500', ts: T0 - min(age), focus_ms: 10 }, events: [{ domain: 'a.example', ts: T0 - min(age), focus_ms: 1 }] });
  assert.equal(buildBrowser(mk(9), projects, { now: T0 }).current.live, true);
  assert.equal(buildBrowser(mk(10), projects, { now: T0 }).current.live, true);
  assert.equal(buildBrowser(mk(10.1), projects, { now: T0 }).current, null);
});

test('a recent event with no live tab gives a non-live current; an old one gives none', () => {
  const fresh = { updated: new Date(T0 - min(2)).toISOString(), live: null, events: [{ domain: 'a.example', host: 'a.example', ts: T0 - min(3), focus_ms: 5 }] };
  const b = buildBrowser(fresh, projects, { now: T0 });
  assert.equal(b.current.domain, 'a.example');
  assert.equal(b.current.live, false);
  const old = { updated: new Date(T0 - 5 * 86400000).toISOString(), live: null, events: [{ domain: 'a.example', host: 'a.example', ts: T0 - 5 * 86400000, focus_ms: 5 }] };
  assert.equal(buildBrowser(old, projects, { now: T0 }).current, null);
});

test('an uncaptured block still carries lastSignalAt from updated (or null)', () => {
  assert.equal(buildBrowser({ updated: '2026-03-01T00:00:00.000Z', events: [] }, projects, { now: T0 }).lastSignalAt, '2026-03-01T00:00:00.000Z');
  assert.equal(buildBrowser(null, projects, { now: T0 }).lastSignalAt, null);
  assert.equal(buildBrowser(null, projects).firstEventAt, null);
});

test('a future timestamp (clock skew) does not push lastSignalAt past now', () => {
  const activity = { updated: new Date(T0 + min(90)).toISOString(), live: null, events: [{ domain: 'a.example', ts: T0 + min(90), focus_ms: 1 }] };
  const b = buildBrowser(activity, projects, { now: T0 });
  assert.equal(b.lastSignalAt, new Date(T0).toISOString());
});

test('a live tab counts as seen when it was SENT (visit start + focus_ms), so a long visit is not called stale', () => {
  // the visit began 40 minutes ago; the extension sent it 2 minutes ago, so focus_ms is 38 minutes. updated is old on purpose.
  const activity = { updated: new Date(T0 - min(60)).toISOString(), live: { domain: 'localhost', host: 'localhost:5500', port: '5500', ts: T0 - min(40), focus_ms: min(38) }, events: [{ domain: 'a.example', ts: T0 - min(50), focus_ms: 1 }] };
  const b = buildBrowser(activity, projects, { now: T0 });
  assert.equal(b.current.live, true);
  assert.equal(b.lastSignalAt, new Date(T0 - min(2)).toISOString());
});
