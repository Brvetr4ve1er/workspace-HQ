// Operator Brief engine (spec docs/superpowers/specs/2026-11-05-operator-design.md). Pure: inputs in, brief out.
// Synthetic placeholder inputs only — the real scans are personal and the repo is public.
//   node --test dashboard/brief-core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBrief, shouldToast, RULES, SEV_RANK, STANDING_EXEMPT } from './brief-core.mjs';

const NOW = new Date('2026-11-05T10:00:00Z');
const H = 3600e3, D = 24 * H;
const iso = (msAgo) => new Date(NOW.getTime() - msAgo).toISOString();

// a project with clean git unless overridden
const proj = (id, git = {}, risk = {}) => ({ id, name: 'Project ' + id.toUpperCase(), metrics: { git_safety: { dirty: 0, ahead: 0, unpushed: false, ...git }, risk_security: { secrets_found: 0, ...risk } } });
const scan = (o = {}) => ({ scan: { date: o.date || iso(2 * H) }, projects: o.projects || [proj('a')], quests: o.quests || [] });
const base = (o = {}) => ({ scan: scan(o.scan), liveScan: o.liveScan ?? { state: 'done', endedAt: iso(2 * H), code: 0 }, pc: o.pc ?? { scanned_at: iso(H), organs: [] },
  money: o.money ?? null, moneyMeta: o.moneyMeta ?? null, hub: o.hub ?? { webCount: 5, lastSyncAt: iso(H) }, errors: o.errors || [] });
const run = (inputs, dismissed = []) => computeBrief(inputs, { now: NOW, dismissed });
// the senses' sources (brief-sources.js shapes), all fresh unless overridden
const fresh = () => iso(3 * H);
const vercelWith = (state) => ({ state: 'ok', at: fresh(), partial: false, projects: [{ name: 'alpha-site', prod: { state, at: iso(H) }, deploys: [] }] });
const repoOf = (o = {}) => ({ full: 'owner/alpha-site', name: 'alpha-site', ci: 'failure', archived: false, fork: false, pushedAt: iso(2 * D), lastCommit: { at: iso(2 * D), title: 'placeholder' }, ...o });
const githubWith = (o = {}) => ({ state: 'ok', at: fresh(), partial: false, repos: [], waiting: [], ...o });
const withSenses = (o, extra) => ({ ...base(o), ...extra });
const rules = (b) => b.items.map((i) => i.rule);

test('a healthy, fresh workspace has nothing to say', () => {
  const b = run(base());
  assert.deepEqual(b.items, []);
  assert.equal(b.more, 0);
  assert.equal(b.v, 1);
  assert.equal(b.generatedAt, NOW.toISOString());
});

test('each rule fires on its condition, with its severity and action', () => {
  const cases = [
    ['scan-failed', 'high', { kind: 'scan' }, base({ liveScan: { state: 'failed', endedAt: iso(5 * 60e3), code: 1 } })],
    ['secrets', 'high', { kind: 'go', tab: 'projects', projectId: 'a' }, base({ scan: { projects: [proj('a', {}, { secrets_found: 2 })] } })],
    ['money-late', 'high', { kind: 'go', tab: 'money', sub: 'runway' }, base({ money: { hasAccounts: true, accounts: [], obligations: [{ id: 'o1', name: 'Rent', status: 'late', due: '1 Nov', dueLabel: '4 days late' }] } })],
    ['pc-blood', 'high', { kind: 'go', tab: 'system', sub: 'machine' }, base({ pc: { scanned_at: iso(H), organs: [{ id: 'disk', label: 'Disk', status: 'blood', diagnosis: 'C: is 98% full' }] } })],
    ['quest-red', 'high', { kind: 'go', tab: 'tasks' }, base({ scan: { quests: [{ id: 'q1', title: 'Rotate the leaked key', tier: 'red', status: 'open', project_id: 'a' }] } })],
    ['scan-stale', 'med', { kind: 'scan' }, base({ scan: { date: iso(2 * D) } })],
    ['unpushed', 'med', { kind: 'go', tab: 'projects', projectId: 'a' }, base({ scan: { projects: [proj('a', { ahead: 3 })] } })],
    ['money-stale', 'med', { kind: 'go', tab: 'money', sub: 'today' }, base({ money: { hasAccounts: true, accounts: [{ id: 'c1', name: 'Cash', stale: true, confirmed: '9 days ago', anchorAt: iso(9 * D) }], obligations: [] }, moneyMeta: { lastExportAt: iso(D) } })],
    ['pc-ember', 'med', { kind: 'go', tab: 'system', sub: 'machine' }, base({ pc: { scanned_at: iso(H), organs: [{ id: 'startup', label: 'Startup', status: 'ember', diagnosis: '14 startup apps' }] } })],
    ['dirty', 'low', { kind: 'go', tab: 'projects', projectId: 'a' }, base({ scan: { projects: [proj('a', { dirty: 12 })] } })],
    ['money-backup', 'low', { kind: 'go', tab: 'money', sub: 'today' }, base({ money: { hasAccounts: true, accounts: [], obligations: [] }, moneyMeta: null })],
    ['claude-sync', 'low', { kind: 'go', tab: 'claude', sub: 'chats' }, base({ hub: { webCount: 0, lastSyncAt: null } })],
  ];
  // the six senses (brief-senses.mjs) slot into RULES by position; the table below is in RULES order
  cases.splice(2, 0, ['prod-deploy-error', 'high', { kind: 'go', tab: 'projects', sub: 'accounts' }, withSenses({}, { vercel: vercelWith('error') })]);
  cases.splice(8, 0, ['ci-red', 'med', { kind: 'go', tab: 'projects', sub: 'github' }, withSenses({}, { github: githubWith({ repos: [repoOf()] }) })]);
  cases.splice(9, 0, ['session-left-dirty', 'med', { kind: 'go', tab: 'projects', projectId: 'a' }, withSenses({ scan: { projects: [proj('a', { dirty: 12 })] } }, {
    sessions: [{ id: 's1', projectId: 'hp1', hqProjectId: 'a', cwd: 'C:/placeholder/a', lastAt: iso(5 * H) }], hubProjects: [{ id: 'hp1', hqProjectId: 'a', linkState: 'confirmed' }], docsRoot: 'C:/placeholder' })]);
  cases.splice(10, 0, ['session-waiting', 'med', { kind: 'go', tab: 'claude', sub: 'sessions' }, withSenses({}, { sessionBoard: { state: 'ok', sessions: [{ id: 's1', project: { name: 'Alpha Site' }, state: 'waiting-tool', lastAt: iso(40 * 60e3) }] } })]);
  cases.splice(15, 0, ['review-waiting', 'low', { kind: 'go', tab: 'projects', sub: 'github' }, withSenses({}, { github: githubWith({ waiting: [{ repo: 'owner/alpha-site', number: 1, updatedAt: iso(D), draft: false }] }) })]);
  cases.splice(16, 0, ['reboot-pending', 'low', { kind: 'go', tab: 'system', sub: 'machine' }, withSenses({}, { pcDetail: { scannedAt: fresh(), rebootPending: true } })]);
  cases.splice(17, 0, ['money-empty', 'low', { kind: 'go', tab: 'money', sub: 'today' }, base({ money: { hasAccounts: false, accounts: [], obligations: [] } })]);
  // the six Security rules (brief-security.mjs) slot in by their RULES neighbours
  const put = (after, c) => cases.splice(cases.findIndex((x) => x[0] === after) + 1, 0, c);
  const sec = (o) => withSenses({}, { security: { v: 1, at: iso(2 * H), counts: {}, exportsFound: 0, conflicts: 0, ...o } });
  put('secrets', ['plain-export-found', 'high', { kind: 'go', tab: 'security', sub: 'health' }, sec({ exportsFound: 1 })]);
  put('plain-export-found', ['vault-conflict', 'high', { kind: 'go', tab: 'security', sub: 'health' }, sec({ conflicts: 1 })]);
  put('quest-red', ['accounts-breached', 'med', { kind: 'go', tab: 'security', sub: 'health' }, sec({ counts: { breached: 1 } })]);
  put('money-empty', ['passwords-reused', 'low', { kind: 'go', tab: 'security', sub: 'health' }, sec({ counts: { reused: 2 } })]);
  put('passwords-reused', ['footprint-stale', 'low', { kind: 'go', tab: 'security' }, sec({ refreshedAt: iso(40 * D) })]);
  put('footprint-stale', ['email-2fa-first', 'low', { kind: 'go', tab: 'security', sub: 'setup' }, sec({ walkthroughStarted: true, email2faDone: false })]);
  put('scan-stale', ['scan-unfinished', 'med', { kind: 'scan' }, withSenses({}, { lastRun: { v: 1, by: 'nightly', startedAt: iso(3 * H), updatedAt: iso(3 * H), endedAt: iso(2 * H), state: 'failed', end: true, steps: [{ name: 'step', status: 'failed' }] } })]);
  assert.deepEqual(cases.map((c) => c[0]), RULES, 'one case per rule, in rule order');
  for (const [rule, severity, action, inputs] of cases) {
    const b = run(inputs);
    const it = b.items.find((i) => i.rule === rule);
    assert.ok(it, rule + ' fires: got ' + JSON.stringify(rules(b)));
    assert.equal(it.severity, severity, rule);
    assert.deepEqual(it.action, action, rule);
    for (const k of ['key', 'text', 'why', 'source', 'age']) assert.ok(typeof it[k] === 'string' && it[k].length > 0, rule + ' has ' + k);
    assert.ok(it.key.startsWith(rule + ':'), rule + ' key is rule-prefixed: ' + it.key);
    assert.ok(Number.isInteger(it.count) && it.count >= 0, rule + ' carries the additive count field');
  }
});

test('below the thresholds nothing fires (no false alarms)', () => {
  const b = run(base({ scan: { date: iso(30 * H), projects: [proj('a', { dirty: 9 })] }, money: { hasAccounts: false, accounts: [], obligations: [] }, hub: { webCount: 3, lastSyncAt: iso(2 * D) } }));
  assert.deepEqual(rules(b), ['money-empty'], 'scan 30 h old, 9 dirty files, sync 2 d ago: all quiet — only the money sense says Money is not set up');
  const set = run(base({ scan: { date: iso(30 * H), projects: [proj('a', { dirty: 9 })] }, money: { hasAccounts: true, accounts: [], obligations: [] }, moneyMeta: { lastExportAt: iso(D) }, hub: { webCount: 3, lastSyncAt: iso(2 * D) } }));
  assert.deepEqual(rules(set), [], 'with Money set up and exported, nothing fires');
});

test('ranking: severity first, then rule order; cap 3, the rest counted in more', () => {
  const b = run(base({
    scan: { date: iso(3 * D), projects: [proj('a', { dirty: 20, ahead: 2 }, { secrets_found: 1 })], quests: [{ id: 'q1', title: 'Fix the build', tier: 'red', status: 'open', project_id: 'a' }] },
    liveScan: { state: 'failed', endedAt: iso(60e3), code: 2 },
  }));
  assert.deepEqual(rules(b), ['scan-failed', 'secrets', 'quest-red']);
  assert.equal(b.more, 3, 'scan-stale, unpushed and dirty matched but did not fit');
  assert.deepEqual(b.items.map((i) => i.severity), ['high', 'high', 'high']);
  assert.deepEqual(Object.keys(SEV_RANK), ['high', 'med', 'low']);
});

test('a dismissed key stays hidden; a worse value is a new key and shows again', () => {
  const at8 = base({ scan: { projects: [proj('a', { dirty: 12 })] } });
  const key = run(at8).items[0].key;
  assert.equal(key, 'dirty:a:12');
  assert.deepEqual(run(at8, [key]).items, [], 'dismissed');
  assert.equal(run(at8, [key]).more, 0, 'a dismissed item is not counted in more');
  const at20 = base({ scan: { projects: [proj('a', { dirty: 20 })] } });
  assert.equal(run(at20, [key]).items[0].key, 'dirty:a:20', 'grew, so it is back');
});

test('a stale balance keys on its anchor: dismissal holds day after day, a re-confirm resets it', () => {
  const acct = (anchorAt, confirmed, stale = true) => base({ money: { hasAccounts: true, accounts: [{ id: 'c1', name: 'Cash', stale, confirmed, anchorAt }], obligations: [] }, moneyMeta: { lastExportAt: iso(D) } });
  const k = run(acct(iso(9 * D), '9 days ago')).items[0].key;
  assert.deepEqual(run(acct(iso(9 * D), '10 days ago'), [k]).items, [], 'the label moved a day, the fact did not: still hidden');
  assert.deepEqual(run(acct(iso(8 * H), 'today', false), [k]).items, [], 're-confirmed: not stale, nothing to say');
  const later = run(acct(iso(20 * D), '20 days ago'), [k]).items;
  assert.equal(later.length, 1, 'stale again on a NEW anchor: back, despite the old dismissal');
  assert.notEqual(later[0].key, k);
});

test('several matches name the worst one and add "and N more"', () => {
  const b = run(base({ scan: { projects: [proj('a', { dirty: 11 }), proj('b', { dirty: 40 }), proj('c', { dirty: 15 })] } }));
  const it = b.items[0];
  assert.equal(it.rule, 'dirty');
  assert.deepEqual(it.action, { kind: 'go', tab: 'projects', projectId: 'b' }, 'the worst one');
  assert.match(it.text, /Project B has 40 uncommitted files and 2 more projects/);
});

test('ages are stated per source; a stale scan says how stale', () => {
  const b = run(base({ scan: { date: iso(2 * D), projects: [proj('a', { dirty: 12 })] } }));
  const stale = b.items.find((i) => i.rule === 'scan-stale'), dirty = b.items.find((i) => i.rule === 'dirty');
  assert.match(stale.text, /2 days old/);
  assert.equal(dirty.age, 'scan 2 d ago');
  assert.equal(dirty.source, 'scan');
});

test('computeBrief tolerates every missing input, and passes source errors through', () => {
  const nothing = computeBrief({ scan: null, liveScan: null, pc: null, money: null, moneyMeta: null, hub: null, errors: [] }, { now: NOW, dismissed: [] });
  assert.deepEqual(nothing.items, []);
  assert.deepEqual(nothing.errors, []);
  const garbage = computeBrief({ scan: { projects: 'nope', quests: 7 }, liveScan: 'x', pc: { organs: null }, money: { accounts: null }, moneyMeta: 3, hub: [], errors: [{ source: 'pc-health', error: 'unreadable' }] }, { now: NOW, dismissed: [] });
  assert.deepEqual(garbage.items, [], 'wrong shapes are skipped, never thrown');
  assert.deepEqual(garbage.errors, [{ source: 'pc-health', error: 'unreadable' }]);
  assert.doesNotThrow(() => computeBrief(undefined, undefined));
});

test('names are one line, at most 60 chars', () => {
  const long = { ...proj('a', { dirty: 12 }), name: 'A <b>very</b>\nlong project name '.repeat(6) };
  const it = run(base({ scan: { projects: [long] } })).items[0];
  assert.ok(!/[\n\r]/.test(it.text), 'one line');
  const name = it.text.split(' has ')[0];
  assert.ok([...name].length <= 60, 'name cut to 60: ' + name.length);
});

test('deterministic: same inputs and now, deep-equal brief', () => {
  const i = base({ scan: { projects: [proj('a', { dirty: 12, ahead: 1 })] }, hub: { webCount: 0, lastSyncAt: null } });
  assert.deepEqual(run(i), run(i));
});

// ---- P2: change-only toast ----
const hi = (key) => ({ key, rule: 'secrets', severity: 'high', text: 't ' + key, why: '', source: 'scan', age: '', action: { kind: 'scan' } });
const at = (localHour, dayOffset = 0) => { const d = new Date(2026, 10, 5 + dayOffset, localHour, 30); return d; };

test('shouldToast table: new high toasts once per key per 24 h, never in quiet hours, med never', () => {
  let st = { dismissed: [], toasted: {} };
  let r = shouldToast({ items: [hi('k1')] }, st, at(10)); assert.equal(r.toast && r.toast.key, 'k1', 'new high item toasts'); st = r.state;
  r = shouldToast({ items: [hi('k1')] }, st, at(12)); assert.equal(r.toast, null, 'same key within 24 h: silent'); st = r.state;
  r = shouldToast({ items: [hi('k1')] }, st, at(11, 1)); assert.equal(r.toast, null, 'still the same top a day later: change-only, no daily nag'); st = r.state;
  r = shouldToast({ items: [hi('k9')] }, st, at(12, 1)); assert.equal(r.toast && r.toast.key, 'k9', 'a NEW high item takes the top: toast'); st = r.state;
  r = shouldToast({ items: [hi('k1')] }, st, at(13, 2)); assert.equal(r.toast && r.toast.key, 'k1', 'k1 back on top after another item, 24 h after its toast: toast again'); st = r.state;
  r = shouldToast({ items: [{ ...hi('k2'), severity: 'med' }] }, st, at(14)); assert.equal(r.toast, null, 'med never toasts');
  r = shouldToast({ items: [] }, st, at(14)); assert.equal(r.toast, null, 'nothing to say');
  assert.equal(shouldToast({ items: [hi('k3')] }, st, at(23)).toast, null, '23:30 is quiet');
  assert.equal(shouldToast({ items: [hi('k3')] }, st, new Date(2026, 10, 6, 7, 59)).toast, null, '07:59 is quiet');
  assert.equal(shouldToast({ items: [hi('k3')] }, st, new Date(2026, 10, 6, 8, 0)).toast.key, 'k3', '08:00 is not');
});

test('shouldToast: two items flapping at the top toast once each, and old history is pruned', () => {
  let st = { dismissed: [], toasted: {} }, n = 0;
  for (let h = 9; h < 21; h++) {
    const r = shouldToast({ items: [hi(h % 2 ? 'a' : 'b')] }, st, at(h)); if (r.toast) n++; st = r.state;
  }
  assert.equal(n, 2, 'a and b once each, not 12 toasts');
  const r = shouldToast({ items: [] }, st, at(12, 3));
  assert.deepEqual(r.state.toasted, {}, 'entries older than 24 h are pruned');
});

// ---- the senses: count, overflow, the day-one case, the dirty rule stepping aside ----------------------------------------
test('every item carries count (the rule\'s "and N more" number, 0 when none)', () => {
  const b = run(base({ scan: { projects: [proj('a', {}, { secrets_found: 3 }), proj('b', {}, { secrets_found: 1 }), proj('c', {}, { secrets_found: 2 })] } }));
  assert.equal(b.items[0].rule, 'secrets');
  assert.equal(b.items[0].count, 2, 'two other projects have secrets');
  assert.match(b.items[0].text, /and 2 more projects$/);
  assert.equal(run(base({ scan: { projects: [proj('a', { dirty: 12 })] } })).items[0].count, 0);
});

test('overflow holds the ranked items 4 to 12 (same shape), and the cap of 3 is unchanged', () => {
  const b = run(withSenses({
    scan: { date: iso(3 * D), projects: [proj('a', { dirty: 20, ahead: 2 }, { secrets_found: 1 })], quests: [{ id: 'q1', title: 'Fix the build', tier: 'red', status: 'open', project_id: 'a' }] },
    liveScan: { state: 'failed', endedAt: iso(60e3), code: 2 },
  }, { github: githubWith({ repos: [repoOf()], waiting: [{ repo: 'o/r', number: 1, updatedAt: iso(D), draft: false }] }) }));
  assert.deepEqual(rules(b), ['scan-failed', 'secrets', 'quest-red']);
  assert.deepEqual(b.overflow.map((i) => i.rule), ['scan-stale', 'unpushed', 'ci-red', 'dirty', 'review-waiting'], 'severity first, rule order within a severity');
  assert.equal(b.more, b.overflow.length, 'more counts everything past the top 3');
  assert.deepEqual(Object.keys(b.overflow[0]).sort(), Object.keys(b.items[0]).sort(), 'same shape as an item');
  assert.deepEqual(run(base()).overflow, [], 'a quiet brief has an empty overflow');
  // at most 9 ride along (items 4 to 12)
  const many = run(withSenses({ scan: { date: iso(3 * D), projects: [proj('a', { dirty: 20, ahead: 2 }, { secrets_found: 1 })] } }, { github: githubWith({ repos: [repoOf()] }), vercel: vercelWith('error'), pcDetail: { scannedAt: fresh(), rebootPending: true } }));
  assert.ok(many.overflow.length <= 9);
});

test('day one: three standing highs put a new ci-red item in overflow, not in the top 3', () => {
  const standing = {
    scan: { projects: [proj('a', {}, { secrets_found: 2 })], quests: [{ id: 'q1', title: 'Rotate the leaked key', tier: 'red', status: 'open', project_id: 'a' }] },
    pc: { scanned_at: iso(H), organs: [{ id: 'disk', label: 'Disk', status: 'blood', diagnosis: 'C: is 98% full' }] },
  };
  const b = run(withSenses(standing, { github: githubWith({ repos: [repoOf(), repoOf({ full: 'owner/beta-site', name: 'beta-site' })] }) }));
  assert.deepEqual(rules(b), ['secrets', 'pc-blood', 'quest-red']);
  assert.deepEqual(b.overflow.map((i) => i.rule), ['ci-red']);
  assert.equal(b.overflow[0].count, 1, 'CI is failing on a repo and 1 more');
  assert.equal(b.more, 1);
});

test('the dirty rule does not repeat a project session-left-dirty already names', () => {
  const sess = { sessions: [{ id: 's1', projectId: 'hp1', hqProjectId: 'a', cwd: 'C:/placeholder/a', lastAt: iso(5 * H) }], hubProjects: [{ id: 'hp1', hqProjectId: 'a', linkState: 'confirmed' }], docsRoot: 'C:/placeholder' };
  const both = run(withSenses({ scan: { projects: [proj('a', { dirty: 14 })] } }, sess));
  assert.deepEqual(rules(both), ['session-left-dirty'], 'the project is named once, by the med rule');
  const noSession = run(base({ scan: { projects: [proj('a', { dirty: 14 })] } }));
  assert.deepEqual(rules(noSession), ['dirty']);
  const other = run(withSenses({ scan: { projects: [proj('a', { dirty: 14 }), proj('b', { dirty: 11 })] } }, sess));
  assert.deepEqual(rules(other), ['session-left-dirty', 'dirty'], 'another dirty project still gets the low line');
  assert.match(other.items[1].text, /Project B/);
});

test('dismissing session-left-dirty hides only the project it named, not the ones folded into "and N more"', () => {
  const sess = { sessions: [
    { id: 's1', projectId: 'hp1', hqProjectId: 'a', cwd: 'C:/placeholder/a', lastAt: iso(5 * H) },
    { id: 's2', projectId: 'hp2', hqProjectId: 'b', cwd: 'C:/placeholder/b', lastAt: iso(6 * H) }],
    hubProjects: [{ id: 'hp1', hqProjectId: 'a', linkState: 'confirmed' }, { id: 'hp2', hqProjectId: 'b', linkState: 'confirmed' }], docsRoot: 'C:/placeholder' };
  const inputs = withSenses({ scan: { projects: [proj('a', { dirty: 14 }), proj('b', { dirty: 12 })] } }, sess);
  const before = run(inputs);
  assert.deepEqual(rules(before), ['session-left-dirty']);
  assert.equal(before.items[0].count, 1);
  const after = run(inputs, [before.items[0].key]);
  assert.deepEqual(rules(after), ['dirty'], 'b must not vanish with the dismissed item');
  assert.match(after.items[0].text, /Project B/);
});

test('a sense that throws or sees garbage skips only itself', () => {
  const b = run(withSenses({ scan: { projects: [proj('a', { dirty: 12 })] } }, { github: 'nope', vercel: 7, pcDetail: [], sessions: 'x', hubProjects: null, sessionTurns: 3 }));
  assert.deepEqual(rules(b), ['dirty']);
});

// ---- standing: items unchanged for 72 h step aside (2026-11-08, owner-approved) ------------------------------------------------
// firstSeen = brief-state.json's { key: {first, last} }; the engine reads the exact key's first time and never mutates anything
const seen = (o) => Object.fromEntries(Object.entries(o).map(([k, agoMs]) => [k, { first: iso(agoMs), last: iso(0) }]));
const runS = (inputs, firstSeen, dismissed = []) => computeBrief(inputs, { now: NOW, dismissed, firstSeen });
const fourOf = () => base({ scan: { projects: [proj('a', { dirty: 12 }), proj('s', {}, { secrets_found: 1 })], quests: [{ id: 'q1', title: 'Placeholder quest', tier: 'red', status: 'open' }] } });

test('standing: 71 h stays on the brief, 72 h steps aside, with its first time as since', () => {
  const k = 'dirty:a:12';
  let b = runS(base({ scan: { projects: [proj('a', { dirty: 12 })] } }), seen({ [k]: 71 * H }));
  assert.deepEqual(b.items.map((i) => i.key), [k]); assert.deepEqual(b.standing, []);
  b = runS(base({ scan: { projects: [proj('a', { dirty: 12 })] } }), seen({ [k]: 72 * H }));
  assert.deepEqual(b.items, []); assert.equal(b.standing.length, 1);
  assert.equal(b.standing[0].key, k); assert.equal(b.standing[0].since, iso(72 * H)); assert.equal(b.standing[0].rule, 'dirty');
  assert.equal(b.standing[0].count, 0); assert.equal(b.standing[0].severity, 'low');
});

test('standing: without firstSeen (or a key it has not seen) nothing steps aside', () => {
  const inputs = base({ scan: { projects: [proj('a', { dirty: 12 })] } });
  assert.deepEqual(computeBrief(inputs, { now: NOW }).standing, []);
  assert.equal(computeBrief(inputs, { now: NOW }).items.length, 1);
  assert.deepEqual(runS(inputs, seen({ 'dirty:a:99': 9 * D })).standing, [], 'a worse value is a new key: its clock starts fresh');
  assert.deepEqual(runS(inputs, { 'dirty:a:12': { first: 'garbage', last: iso(0) } }).standing, []);
  assert.deepEqual(runS(inputs, { 'dirty:a:12': { first: new Date(NOW.getTime() + H).toISOString(), last: iso(0) } }).standing, [], 'a first time in the future is not old');
});

test('standing: a changed value is a new key, so a worse count starts fresh and rises', () => {
  const was = runS(base({ scan: { projects: [proj('a', { dirty: 12 })] } }), seen({ 'dirty:a:12': 5 * D }));
  assert.equal(was.standing.length, 1);
  const now = runS(base({ scan: { projects: [proj('a', { dirty: 15 })] } }), seen({ 'dirty:a:12': 5 * D }));
  assert.deepEqual(now.items.map((i) => i.key), ['dirty:a:15']); assert.deepEqual(now.standing, []);
});

test('standing: secrets are exempt and keep their place, however old', () => {
  const b = runS(fourOf(), seen({ 'secrets:s:1': 30 * D, 'quest-red:q1': 30 * D }));
  // batch 6: with only 2 fresh rows the standing quest may take the LAST slot as an aged row on this UTC day (day index mod 2 == 0 at NOW); it is not in standing that day
  assert.deepEqual(b.items.map((i) => i.rule), ['secrets', 'dirty', 'quest-red'], 'secrets stays, the fresh dirty row follows, the standing quest is the aged third');
  assert.deepEqual(b.items.map((i) => !!i.aged), [false, false, true]);
  assert.deepEqual(b.standing, []);
});

test('standing: a dismissed key never counts, standing or not', () => {
  const b = runS(fourOf(), seen({ 'quest-red:q1': 30 * D, 'dirty:a:12': 30 * D }), ['quest-red:q1']);
  assert.deepEqual(b.standing.map((i) => i.key), ['dirty:a:12']);
  assert.ok(![...b.items, ...b.overflow, ...b.standing].some((i) => i.key === 'quest-red:q1'));
});

test('standing: fresh items rise into the top 3, standing keep their rank and are not counted in more', () => {
  const inputs = base({ scan: { projects: [proj('s', {}, { secrets_found: 1 }), proj('u', { ahead: 2, unpushed: true }), proj('a', { dirty: 12 })], quests: [{ id: 'q1', title: 'Placeholder quest', tier: 'red', status: 'open' }] } });
  const plain = run(inputs);
  assert.deepEqual(plain.items.map((i) => i.rule), ['secrets', 'quest-red', 'unpushed']); assert.equal(plain.more, 1);
  const b = runS(inputs, seen({ 'quest-red:q1': 4 * D, 'unpushed:u:2': 5 * D }));
  assert.deepEqual(b.items.map((i) => i.rule), ['secrets', 'dirty'], 'the dirty item rose into the slots');
  assert.equal(b.more, 0, 'more counts only what is fresh and hidden');
  assert.deepEqual(b.standing.map((i) => i.rule), ['quest-red', 'unpushed'], 'ranked as before');
  assert.deepEqual(b.standing.map((i) => i.since), [iso(4 * D), iso(5 * D)]);
  assert.deepEqual(Object.keys(b.standing[0]), [...Object.keys(b.items[0]), 'since']);
});

test('standing: the brief keeps every other field, and does not mutate firstSeen', () => {
  const fs0 = seen({ 'dirty:a:12': 4 * D }), copy = JSON.stringify(fs0);
  const b = runS(base({ scan: { projects: [proj('a', { dirty: 12 })] } }), fs0);
  assert.equal(JSON.stringify(fs0), copy);
  assert.deepEqual(Object.keys(b), ['v', 'generatedAt', 'items', 'more', 'overflow', 'standing', 'quiet', 'errors']);
  assert.equal(b.quiet, null, 'no quiet inputs, no quiet line');
  assert.equal(b.v, 1); assert.deepEqual(b.errors, []);
});

test('standing: toasts are unchanged - the table above is untouched, and a stepped-aside high item hands the top to the next one', () => {
  const inputs = base({ scan: { projects: [proj('a', { dirty: 12 })], quests: [{ id: 'q1', title: 'Placeholder quest', tier: 'red', status: 'open' }] } });
  const b = runS(inputs, seen({ 'quest-red:q1': 4 * D }));
  assert.equal(b.items[0].rule, 'dirty');
  const r = shouldToast(b, { toasted: {}, lastTop: 'quest-red:q1' }, new Date(2026, 10, 5, 12, 0, 0));
  assert.equal(r.toast, null, 'a low item on top never toasts');
  assert.equal(r.state.lastTop, 'dirty:a:12');
});

// ---- batch 6: group rows, the aged slot, the quiet lane (brief-quiet.mjs; every field additive) ----------------------------------------------
test('batch 6: a collapsed group row gains group{}, a single row does not, and the row keeps its own action', () => {
  const many = run(base({ scan: { projects: [proj('a', { dirty: 20 }), proj('b', { dirty: 12 }), proj('c', { dirty: 14 })] } }));
  assert.equal(many.items[0].count, 2);
  assert.deepEqual(many.items[0].group, { n: 3, sinceAt: null, listAction: { kind: 'go', tab: 'projects', sub: 'grid' } });
  assert.equal(many.items[0].action.projectId, 'a', 'the Commit verb still reads the worst project');
  const one = run(base({ scan: { projects: [proj('a', { dirty: 12 })] } }));
  assert.equal('group' in one.items[0], false);
});

test('batch 6: group.sinceAt comes from the stable group:<rule> key, not the worst item key', () => {
  const inputs = base({ scan: { projects: [proj('a', { dirty: 12 }), proj('b', { dirty: 15 })] } });
  const b = runS(inputs, seen({ 'group:dirty': 2 * D }));
  assert.equal(b.items[0].group.sinceAt, iso(2 * D));
});

test('batch 6: the aged slot - never with 3 fresh rows, never a toast, never a second row, and the quiet line is not an item', () => {
  const three = runS(base({ scan: { projects: [proj('s', {}, { secrets_found: 1 }), proj('u', { ahead: 2, unpushed: true }), proj('a', { dirty: 12 })], quests: [{ id: 'q1', title: 'Placeholder quest', tier: 'red', status: 'open' }] } }), seen({ 'quest-red:q1': 4 * D }));
  assert.equal(three.items.length, 3); assert.ok(three.items.every((i) => !i.aged));
  const b = runS(fourOf(), seen({ 'quest-red:q1': 30 * D }));
  assert.equal(b.items.filter((i) => i.aged).length, 1); assert.ok(b.items.length <= 3);
  assert.equal(b.items[2].aged.since, iso(30 * D));
  assert.equal('since' in b.items[2], false);
  const alone = { ...b, items: [b.items[2]] };
  assert.equal(shouldToast(alone, { toasted: {}, lastTop: null }, new Date(2026, 10, 5, 12, 0, 0)).toast, null, 'an aged high row never toasts');
  assert.equal(shouldToast(alone, { toasted: {}, lastTop: null }, new Date(2026, 10, 5, 12, 0, 0)).state.lastTop, null);
  const plainHigh = { items: [{ ...b.items[2], aged: undefined }] }; delete plainHigh.items[0].aged;
  assert.ok(shouldToast(plainHigh, { toasted: {}, lastTop: null }, new Date(2026, 10, 5, 12, 0, 0)).toast, 'the same row without aged still toasts');
});

test('batch 6: the quiet lane comes from inputs.quiet, is one line, and is never an item, overflow, more or a toast', () => {
  const q = { security: { started: false }, bridge: { paired: true }, moneyOpened: true, sources: [] };
  const b = run({ ...base(), quiet: q });
  assert.equal(b.quiet.rule, 'quiet-security-unstarted');
  assert.deepEqual(b.items, []); assert.deepEqual(b.overflow, []); assert.equal(b.more, 0);
  assert.equal(shouldToast(b, { toasted: {}, lastTop: null }, new Date(2026, 10, 5, 12, 0, 0)).toast, null);
  assert.equal(run(base()).quiet, null);
});

// batch 8: every row says what it is about (in memory only: brief.js strips it before data/brief.json is written)
test('batch 8: a row carries its subject: the project, bill, quest or account it names, and an empty one for a rule about nothing in particular', () => {
  const b = run(base({ scan: { projects: [proj('a', { dirty: 12 }), proj('b', { ahead: 2 })], quests: [{ id: 'q-9', title: 'Placeholder quest', tier: 'red', status: 'open' }] } }));
  const by = Object.fromEntries(b.items.concat(b.overflow).map((i) => [i.rule, i.subject]));
  assert.equal(by['quest-red'], 'q-9');
  assert.equal(by.unpushed, 'b');
  assert.equal(by.dirty, 'a');
  const stale = run({ ...base(), scan: scan({ date: iso(3 * D) }) }).items.find((i) => i.rule === 'scan-stale');
  assert.equal(stale.subject, '', 'scan-stale is about the scan as a whole');
  for (const i of b.items.concat(b.overflow)) assert.equal(typeof i.subject, 'string', i.rule);
});

test('batch 8: the subject is never read out of the key and is cut to 120 characters', () => {
  const long = 'p'.repeat(300);
  const b = run(base({ scan: { projects: [proj(long, { dirty: 12 })] } }));
  assert.equal(b.items[0].subject.length, 120);
  assert.ok(b.items[0].key.includes(long), 'the key itself is unchanged');
});

test('batch 12: the secrets row counts files from the filtered count only, says "25+" when capped, and never fires on test-only hits', () => {
  const textOf = (risk) => { const b = run(base({ scan: { projects: [proj('a', {}, risk)] } })); return b.items.find((i) => i.rule === 'secrets'); };
  assert.equal(textOf({ secrets_found: 3 }).text, 'Project A has 3 files with secrets in plain sight');
  assert.equal(textOf({ secrets_found: 1 }).text, 'Project A has 1 file with secrets in plain sight');
  assert.equal(textOf({ secrets_found: 25, secret_files_capped: true }).text, 'Project A has 25+ files with secrets in plain sight');
  assert.equal(textOf({ secrets_found: 3 }).key, 'secrets:a:3', 'the key is unchanged, so first-seen and dismissals carry over');
  assert.equal(textOf({ secrets_found: 0, secrets_in_tests: 40 }), undefined, 'test-only hits raise no row');
  assert.ok(STANDING_EXEMPT.includes('secrets'), 'still standing-exempt');
});

test('batch 12 dish 2: the unpushed row counts commits on every local branch, and only when a remote holds none of them', () => {
  const unp = (git) => run(base({ scan: { projects: [proj('a', git)] } })).items.find((i) => i.rule === 'unpushed');
  const other = unp({ ahead: 0, unpushed: true, unpushed_commits: 6 });
  assert.ok(other, 'six commits on another branch raise it although the current branch is in step');
  assert.match(other.text, /6 commits not pushed/);
  assert.equal(other.key, 'unpushed:a:6');
  assert.equal(unp({ ahead: 0, unpushed: false, unpushed_commits: 9 }), undefined, 'no remote: the no-remote flag says it, not this row');
  assert.match(unp({ ahead: 3, unpushed: false }).text, /3 commits not pushed/, 'an older scan still reads ahead');
});

// ---- batch 12 dish 4: memory says blood only when two samples agree; the restart organ is the reboot-pending rule's ----
const ramOrgan = (status) => ({ id: 'ram', label: 'Memory', status, diagnosis: '0.7 GB available of 15 GB' });
const liveAt = (msAgo, o = {}) => ({ at: iso(msAgo), availMB: 600, commitPct: 70, ...o });
const withLive = (organs, machineLive, scanMsAgo = 15 * 60e3) => ({ ...base({ pc: { scanned_at: iso(scanMsAgo), organs } }), machineLive });

test('memory blood needs two samples: the scan alone is only an ember', () => {
  const alone = run(withLive([ramOrgan('blood')], []));
  assert.deepEqual(rules(alone), ['pc-ember']);
  assert.equal(alone.items[0].severity, 'med');
  const missing = run(base({ pc: { scanned_at: iso(H), organs: [ramOrgan('blood')] } }));   // no machineLive input at all (an older caller)
  assert.deepEqual(rules(missing), ['pc-ember']);
});

test('memory blood fires when a live reading agrees with the scan, or two live readings agree', () => {
  const agree = run(withLive([ramOrgan('blood')], [liveAt(10 * 60e3)]));
  assert.deepEqual(rules(agree), ['pc-blood']);
  assert.equal(agree.items[0].severity, 'high');
  // the live reading is fine now: the moment passed, so no blood
  assert.deepEqual(rules(run(withLive([ramOrgan('blood')], [liveAt(10 * 60e3, { availMB: 5000 })]))), ['pc-ember']);
  // two live readings agree even when the scan's own sample was calm
  const two = run(withLive([ramOrgan('grace')], [liveAt(5 * 60e3), liveAt(20 * 60e3, { availMB: 800 })]));
  assert.deepEqual(rules(two), ['pc-blood']);
  assert.match(two.items[0].text, /two live readings agree/);
  // one live critical reading with a calm scan is nothing
  assert.deepEqual(rules(run(withLive([ramOrgan('grace')], [liveAt(5 * 60e3)]))), []);
  // commit charge over 90 counts as critical too
  assert.deepEqual(rules(run(withLive([ramOrgan('blood')], [liveAt(5 * 60e3, { availMB: 4000, commitPct: 93 })]))), ['pc-blood']);
});

test('a live reading taken hours from the scan does not back the scan; two live readings still do', () => {
  // scan 5 h ago, one critical live reading 10 min ago: 4 h 50 min apart, so no blood
  assert.deepEqual(rules(run(withLive([ramOrgan('blood')], [liveAt(10 * 60e3)], 5 * H))), ['pc-ember']);
  // within 30 minutes of the scan (the reading came a little later): blood
  assert.deepEqual(rules(run(withLive([ramOrgan('blood')], [liveAt(10 * 60e3)], 35 * 60e3))), ['pc-blood']);
  // two live readings do not need the scan at all
  assert.deepEqual(rules(run(withLive([ramOrgan('blood')], [liveAt(10 * 60e3), liveAt(40 * 60e3)], 5 * H))), ['pc-blood']);
});

test('a live reading older than six hours is not a second sample', () => {
  assert.deepEqual(rules(run(withLive([ramOrgan('blood')], [liveAt(7 * H)]))), ['pc-ember']);
  assert.deepEqual(rules(run(withLive([ramOrgan('grace')], [liveAt(5 * 60e3), liveAt(7 * H)]))), []);
});

test('other organs keep their own status, and the restart organ never doubles the reboot-pending row', () => {
  const b = run(withLive([{ id: 'disk', label: 'Storage', status: 'blood', diagnosis: 'C: is 98% full' }, { id: 'restart', label: 'Restart', status: 'ember', diagnosis: 'A restart is pending' }], []));
  assert.deepEqual(rules(b), ['pc-blood']);
  assert.equal(b.items[0].key, 'pc-blood:disk');
});
