// The Brief's screen-safe projection (spec: "the spine projection"). PURE: no IO, no clock — `now` is passed in.
//
// projectBrief(brief, { now, firstSeen }) → null | {
//   v:1, generatedAt, ageMinutes, stale, counts:{high,med,low},
//   items:[{ ref, rule, severity, sevWord, text, count, isNew, age, nav:{kind,tab,sub} }],
//   overflow:[{ ref, rule, severity, text, count, isNew }], overflowLine, more, errorSources:[source names],
//   standing: null | { count, since:'YYYY-MM-DD', line:'2 standing since 5 Nov' },   (the items that stepped aside after 72 h: a count and the date, never a ref or a name)
//   quiet: null | { ref, rule, text } }   (batch 6: the one quiet line of the day; fixed wording by rule id, a source KIND only; items[] also gain `aged` (bool: a standing row re-admitted to the last slot))
//
// This is the ONLY text the tray, the toolbar badge and any later phone door may show. It is built from an allowlist:
// wording comes from one fixed table keyed by rule id (never from the item's own text, which names projects, bills and
// quests), `ref` is a one-way hash of the item key, `nav` is {kind, tab, sub} (never a project id), and `why`, names,
// amounts, paths and ids never get in. `count` is the item's additive "and N more" number (0 when none): the wording
// reads "N repos" as count + 1.
import { createHash } from 'node:crypto';
import { QUIET_TEXT, DARK_LABEL } from './brief-quiet.mjs';

export const STALE_MIN = 30;       // a brief older than this says so
export const NEW_MS = 24 * 3600e3; // "new" = first seen in the last 24 h
export const SEV_WORD = { high: 'urgent', med: 'soon', low: 'when you can' };
export const REF_LEN = 12;
const FALLBACK = 'Something needs you';

// one row per RULES id: text = the row wording, short = the phrase on the "+N more" line. `{n}` is count + 1 when count > 0.
// A row with no `many` reads the same whatever the count.
export const WORDING = {
  'scan-failed': { one: 'The last scan failed', short: 'the last scan failed' },
  secrets: { one: 'A project has secrets in plain sight', many: '{n} projects have secrets in plain sight', short: 'secrets in plain sight', shortMany: 'secrets in {n} projects' },
  'prod-deploy-error': { one: 'A production deploy failed', many: '{n} production deploys failed', short: 'a production deploy failed', shortMany: '{n} production deploys failed' },
  'money-late': { one: 'A bill is late', many: '{n} bills are late', short: 'a bill is late', shortMany: '{n} bills are late' },
  'pc-blood': { one: 'The PC reports something critical', many: 'The PC reports {n} critical things', short: 'the PC is critical', shortMany: '{n} critical PC issues' },
  'quest-red': { one: 'A critical quest is open', many: '{n} critical quests are open', short: 'a critical quest is open', shortMany: '{n} critical quests' },
  'scan-stale': { one: 'Scan data is out of date', short: 'scan data is out of date' },
  unpushed: { one: 'A project has work not pushed', many: '{n} projects have work not pushed', short: 'work not pushed', shortMany: 'work not pushed in {n} projects' },
  'ci-red': { one: 'CI is failing on a repo', many: 'CI is failing on {n} repos', short: 'CI failing on a repo', shortMany: 'CI failing on {n} repos' },
  'session-left-dirty': { one: 'A Claude session left uncommitted work', many: '{n} Claude sessions left uncommitted work', short: 'a session left uncommitted work', shortMany: '{n} sessions left uncommitted work' },
  'session-waiting': { one: 'A Claude session has waited on a tool for a while', many: '{n} Claude sessions have waited on a tool for a while', short: 'a session has waited on a tool', shortMany: '{n} sessions have waited on a tool' },
  'money-stale': { one: 'An account needs confirming', many: '{n} accounts need confirming', short: 'an account needs confirming', shortMany: '{n} accounts need confirming' },
  'pc-ember': { one: 'The PC flags something', many: 'The PC flags {n} things', short: 'the PC flags something', shortMany: 'the PC flags {n} things' },
  dirty: { one: 'A project has many uncommitted files', many: '{n} projects have many uncommitted files', short: 'many uncommitted files', shortMany: 'many uncommitted files in {n} projects' },
  'money-backup': { one: 'Money has no recent backup', short: 'no recent Money backup' },
  'review-waiting': { one: 'A pull request is waiting on you', many: '{n} pull requests are waiting on you', short: 'a pull request waiting', shortMany: '{n} pull requests waiting' },
  'reboot-pending': { one: 'This PC is waiting for a restart', short: 'a restart is pending' },
  'money-empty': { one: "Money isn't set up yet", short: 'Money is not set up yet' },
  'scan-unfinished': { one: 'The last scan did not finish', short: 'the last scan did not finish' },
  'claude-sync': { one: "claude.ai chats aren't syncing", short: "claude.ai chats aren't syncing" },
  // the Security rules (brief-security.mjs): counts only, never a site, a title or a file name
  'plain-export-found': { one: 'A file that may be a plain password export is sitting in a folder', many: '{n} files that may be plain password exports are sitting in folders', short: 'a possible plain password export', shortMany: '{n} possible plain password exports' },
  'vault-conflict': { one: 'The password vault has a sync conflict copy', many: 'The password vault has {n} sync conflict copies', short: 'a vault sync conflict', shortMany: '{n} vault sync conflicts' },
  'accounts-breached': { one: 'A saved password appears in a public breach list', many: '{n} saved passwords appear in public breach lists', short: 'a password in a breach list', shortMany: '{n} passwords in breach lists' },
  'passwords-reused': { one: 'An account shares its password with another', many: '{n} accounts share a password with another account', short: 'a reused password', shortMany: '{n} accounts with a reused password' },
  'footprint-stale': { one: 'The Security map is out of date', short: 'the Security map is out of date' },
  'email-2fa-first': { one: 'Your main email still needs two-step sign-in', short: 'main email needs two-step sign-in' },
  // the quiet lane (brief-quiet.mjs, batch 6): one fixed line a day, never a slot; the per-kind words for a sensor gone dark are DARK_LABEL's, kind-only
  'quiet-security-unstarted': { one: QUIET_TEXT['quiet-security-unstarted'], short: 'the Security walkthrough has not been started' },
  'quiet-bridge-unpaired': { one: QUIET_TEXT['quiet-bridge-unpaired'], short: 'the browser extension is not paired' },
  'quiet-money-unopened': { one: QUIET_TEXT['quiet-money-unopened'], short: 'Money has never been opened' },
  'quiet-source-dark': { one: 'A reading has stopped updating', short: 'a reading has stopped updating' },
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const arr = (x) => (Array.isArray(x) ? x : []);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const msOf = (t) => { const n = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };
const nowMs = (n) => (n instanceof Date ? n.getTime() : typeof n === 'number' && Number.isFinite(n) ? n : 0);
const cnt = (c) => (typeof c === 'number' && Number.isInteger(c) && c > 0 && c < 1e6 ? c : 0);
const fill = (s, n) => s.replace('{n}', String(n));

export const refOf = (key) => createHash('sha256').update(String(key)).digest('hex').slice(0, REF_LEN);

function phrase(rule, count, short) {
  const w = own(WORDING, rule) ? WORDING[rule] : null;
  if (!w) return short ? 'something else' : FALLBACK;
  const c = cnt(count);
  if (short) return c > 0 && w.shortMany ? fill(w.shortMany, c + 1) : w.short;
  return c > 0 && w.many ? fill(w.many, c + 1) : w.one;
}

// the only values nav may carry: short lowercase tab / sub names from the app's own routes
const SEG = /^[a-z]{2,16}$/;
function navOf(action) {
  if (!isObj(action)) return { kind: null, tab: null, sub: null };
  if (action.kind === 'scan') return { kind: 'scan', tab: null, sub: null };
  if (action.kind === 'go') return { kind: 'go', tab: typeof action.tab === 'string' && SEG.test(action.tab) ? action.tab : null, sub: typeof action.sub === 'string' && SEG.test(action.sub) ? action.sub : null };
  return { kind: null, tab: null, sub: null };
}
const AGE = /^[A-Za-z0-9.\- ]{1,40}$/;   // 'github.json 3 h ago', 'scan 2 h ago', 'live' — never free text

// the quiet line: fixed words by rule id (a dark sensor by its KIND through DARK_LABEL); an unknown rule or kind gives nothing, never free text
function quietOf(q) {
  if (!isObj(q) || typeof q.key !== 'string' || typeof q.rule !== 'string') return null;
  let text = null;
  if (q.rule === 'quiet-source-dark') text = typeof q.kind === 'string' && own(DARK_LABEL, q.kind) ? DARK_LABEL[q.kind].text : null;
  else if (own(QUIET_TEXT, q.rule)) text = QUIET_TEXT[q.rule];
  return text ? { ref: refOf(q.key), rule: q.rule, text } : null;
}

export function projectBrief(brief, { now, firstSeen } = {}) {
  if (!isObj(brief)) return null;
  const t = nowMs(now);
  const seen = isObj(firstSeen) ? firstSeen : {};
  const isNew = (key) => { const f = isObj(seen[key]) ? msOf(seen[key].first) : null; return f !== null && t - f >= 0 && t - f < NEW_MS; };
  const live = (it) => isObj(it) && typeof it.key === 'string' && typeof it.rule === 'string' && own(SEV_WORD, it.severity);
  const items = arr(brief.items).filter(live).map((it) => ({
    ref: refOf(it.key), rule: own(WORDING, it.rule) ? it.rule : 'unknown', severity: it.severity, sevWord: SEV_WORD[it.severity],
    text: phrase(it.rule, it.count), count: cnt(it.count), isNew: isNew(it.key),
    age: typeof it.age === 'string' && AGE.test(it.age) ? it.age : '', nav: navOf(it.action), aged: isObj(it.aged),
  }));
  const overflow = arr(brief.overflow).filter(live).map((it) => ({
    ref: refOf(it.key), rule: own(WORDING, it.rule) ? it.rule : 'unknown', severity: it.severity,
    text: phrase(it.rule, it.count), count: cnt(it.count), isNew: isNew(it.key),
  }));
  const counts = { high: 0, med: 0, low: 0 };
  for (const it of items.concat(overflow)) counts[it.severity]++;
  const more = Math.max(0, Math.floor(Number(brief.more)) || 0, overflow.length);
  // "+4 more · CI failing on 4 repos · 2 pull requests waiting": at most two rule phrases, in ranked order, projection wording
  const phrases = arr(brief.overflow).filter(live).slice(0, 2).map((it) => phrase(it.rule, it.count, true));
  const overflowLine = more > 0 ? ['+' + more + ' more'].concat(phrases).join(' · ') : '';
  // standing: how many stepped aside and since when (the oldest) — a count and a date; the items themselves never get in
  let standing = null;
  const sMs = arr(brief.standing).filter((it) => live(it) && msOf(it.since) !== null).map((it) => msOf(it.since));
  if (sMs.length) {
    const d = new Date(Math.min(...sMs)), pad = (n) => String(n).padStart(2, '0');
    standing = { count: sMs.length, since: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()), line: sMs.length + ' standing since ' + d.getDate() + ' ' + MONTHS[d.getMonth()] };
  }
  const gen = msOf(brief.generatedAt);
  const ageMinutes = gen === null ? null : Math.max(0, Math.floor((t - gen) / 60e3));
  const sources = [];
  for (const e of arr(brief.errors)) if (isObj(e) && typeof e.source === 'string' && /^[a-z0-9-]{1,24}$/.test(e.source) && !sources.includes(e.source)) sources.push(e.source);
  return { v: 1, generatedAt: gen === null ? null : new Date(gen).toISOString(), ageMinutes, stale: ageMinutes === null || ageMinutes > STALE_MIN, counts, items, overflow, overflowLine, more, errorSources: sources, standing, quiet: quietOf(brief.quiet) };
}
