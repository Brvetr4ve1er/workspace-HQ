// The "Status · live" rail's Screen time card: gate and minutes must agree — both come
// from the LATEST scan (H.SITES pins to at(0)), not the time-machine-viewed snapshot.
//   node --test dashboard-v5/src/vals/shell.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---- browser globals renderVals / initState touch (same shim as vals.golden.test.mjs) ----
function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: (k) => { m.delete(String(k)); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
const define = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true, enumerable: true });
const mediaQuery = () => ({ matches: false, media: '', addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
define('window', { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, matchMedia: mediaQuery, addEventListener() {}, removeEventListener() {} });
define('document', { documentElement: { clientWidth: 1440, dataset: {} }, addEventListener() {} });
define('localStorage', memStorage());
define('sessionStorage', memStorage());
define('requestAnimationFrame', () => 0);
define('cancelAnimationFrame', () => {});
define('matchMedia', mediaQuery);
define('innerWidth', 1440);
define('innerHeight', 900);

const { Component } = await import('../app.js');
const { createStore } = await import('../live/store.js');
const { proj, scan } = await import('../live/__fixtures__/synthetic.mjs');

const BROWSER = { by_domain: [{ domain: 'docs.example.org', focus_ms: 90 * 60000 }] };
function railCard(scans, snapOffset) {
  localStorage.clear(); sessionStorage.clear();
  const store = createStore({ scans }, null);
  const c = new Component({ store, previewState: 'live', startTab: 'home', theme: 'dark', pet: false });
  Object.assign(c.state, { snapOffset });
  return c.renderVals().amb.find((a) => a.label === 'Screen time');
}

test('viewing an old scan with no browser block still shows the latest minutes', () => {
  // the older scan predates the extension (no browser block); the latest has 90 min
  const scans = [scan('2026-10-01', [proj('a')]), scan('2026-10-02', [proj('a')], { browser: BROWSER })];
  const card = railCard(scans, 1);
  assert.equal(card.title, '1h 30m', 'the live rail shows the latest scan, not "No data yet"');
  assert.match(card.sub, /browser focus/);
});

test('no browser block on the latest scan means "No data yet", whatever is viewed', () => {
  // reversed: the OLD scan has browser data, the latest does not — the live card must not claim it
  const scans = [scan('2026-10-01', [proj('a')], { browser: BROWSER }), scan('2026-10-02', [proj('a')])];
  const card = railCard(scans, 1);
  assert.equal(card.title, 'No data yet');
  assert.match(card.sub, /connect the browser extension/);
});

// ---- the 11th destination (Security, batch 4) has no number key: no digit, no "(n)" title and no palette hint ----
test('the rail: ten destinations keep their digit and "(n)" title, Security (the 11th) has neither', () => {
  localStorage.clear(); sessionStorage.clear();
  const store = createStore({ scans: [scan('2026-10-02', [proj('a')])] }, null);
  const c = new Component({ store, previewState: 'live', startTab: 'home', theme: 'dark', pet: false });
  const nav = c.renderVals().nav;
  assert.equal(nav.length, 11);
  assert.deepEqual(nav.slice(0, 10).map((n) => n.digit), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);
  assert.equal(nav[0].title, 'Home (1)');
  assert.equal(nav[9].title, 'Cosmos (0)');
  const sec = nav[10];
  assert.equal(sec.id, 'security');
  assert.equal(sec.digit, '');
  assert.equal(sec.title, 'Security');
  assert.ok(!/(d)/.test(sec.title), 'no "(n)" in the title');
});

test('the palette: Security is listed under Go to with an empty hint, and a query of "1" does not find it', () => {
  localStorage.clear(); sessionStorage.clear();
  const store = createStore({ scans: [scan('2026-10-02', [proj('a')])] }, null);
  const c = new Component({ store, previewState: 'live', startTab: 'home', theme: 'dark', pet: false });
  Object.assign(c.state, { paletteOpen: true, paletteMode: 'go', paletteQuery: '' });
  const goAll = c.paletteItems().groups.find((g) => g.name === 'Go to').items;
  const s = goAll.find((i) => i.label === 'Security');
  assert.ok(s, 'Security is in the Go to list');
  assert.equal(s.hint, '');
  assert.equal(goAll.find((i) => i.label === 'Home').hint, '1');
  Object.assign(c.state, { paletteQuery: '1' });
  const found = (c.paletteItems().groups.find((g) => g.name === 'Go to') || { items: [] }).items.map((i) => i.label);
  assert.ok(found.includes('Home') && !found.includes('Security'), 'a "1" finds the destination with that digit only: ' + found.join(','));
});

// ---- batch 12 dish 5: the rail says how old the browser data is ----
test('the rail: browser data last seen days ago says "No browser data since <date>" and never "now:"', () => {
  const old = new Date(Date.now() - 4 * 86400000).toISOString();
  const b = { captured: true, updated: old, lastSignalAt: old, firstEventAt: new Date(Date.now() - 6 * 86400000).toISOString(), by_domain: [{ domain: 'docs.example.org', focus_ms: 90 * 60000 }] };
  const store = createStore({ scans: [scan('2026-10-02', [proj('a')], { browser: b })] }, null);
  localStorage.clear(); sessionStorage.clear();
  const c = new Component({ store, previewState: 'live', startTab: 'home', theme: 'dark', pet: false });
  const card = c.renderVals().amb.find((a) => a.label === 'Screen time');
  assert.match(card.sub, /^No browser data since [A-Z][a-z]{2} \d{1,2}$/);
  assert.ok(!card.sub.includes('now:'));
});

test('the rail: fresh browser data says its real window, from the scan\'s own timestamps', () => {
  const recent = new Date(Date.now() - 3 * 60000).toISOString();
  const b = { captured: true, updated: recent, lastSignalAt: recent, firstEventAt: new Date(Date.now() - 2 * 86400000).toISOString(), by_domain: [{ domain: 'docs.example.org', focus_ms: 90 * 60000 }] };
  const store = createStore({ scans: [scan('2026-10-02', [proj('a')], { browser: b })] }, null);
  localStorage.clear(); sessionStorage.clear();
  const c = new Component({ store, previewState: 'live', startTab: 'home', theme: 'dark', pet: false });
  const card = c.renderVals().amb.find((a) => a.label === 'Screen time');
  assert.match(card.sub, /^browser focus \u00b7 [A-Z][a-z]{2} \d{1,2}( - [A-Z][a-z]{2} \d{1,2})?$/);
  assert.equal(card.title, '1h 30m');
});
