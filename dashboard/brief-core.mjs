// Operator Brief engine (spec docs/superpowers/specs/2026-11-05-operator-design.md). PURE: no IO, no clock, no LLM —
// the same inputs and `now` always give the same brief, so it's explainable and works with every model down.
//
// computeBrief(inputs, { now, dismissed, firstSeen }) → { v:1, generatedAt, items:[≤ 3], more, overflow:[items 4 to 12, same shape], standing:[{...item, since}], errors }
//   standing (2026-11-08): an item whose exact key has been on the brief for 72 h or more (firstSeen[key].first, brief-state.json) and
//   was never dismissed steps aside so fresh items take the 3 slots. It keeps its rank among the standing, carries `since` (that first
//   time, ISO) and is NOT counted in `more` (more = what is hidden from the top 3 among the fresh). Security items (STANDING_EXEMPT:
//   secrets, plain-export-found, vault-conflict) never step aside. A worse value is a new key, so its clock starts fresh. Without `firstSeen` nothing is standing.
//   inputs = { scan: latest.json, liveScan: {state, endedAt, code}, pc: pc-health.json, money: the money view,
//              moneyMeta: {lastExportAt}, hub: {webCount, lastSyncAt}, errors: [{source, error}],
//              + the senses' sources (brief-sources.js): github, vercel, pcDetail, sessions, sessionTurns, hubProjects, docsRoot } — any may be null
//   an item = { key, rule, severity, text, why, source, age, action, count }; count = the rule's "and N more" number (0 when none); key = rule:subject:value, so a changed
//   value is a new key and a dismissal only holds while the fact it hid is unchanged.
//   batch 6 (brief-quiet.mjs, additive; every existing field and key unchanged): a collapsed row of a collapsing rule gains group:{n, sinceAt, listAction}; with fewer than 3 fresh rows ONE standing high/med row
//   may take the last slot as an item carrying aged:{since} (never two days running; it leaves `standing` that day; it never toasts); brief.quiet = one fixed fourth line (a quiet fact true now) | null,
//   never a slot, never toasted, never in overflow, `more` or the counts. inputs.quiet = brief-quiet-sources.js's { security, bridge, moneyOpened, sources }.
// shouldToast(brief, state, now) → { toast: item | null, state } — P2's change-only toast decision.

import { SENSE_FNS, sessionDirtyProjectIds, sessionNamedProjectId } from './brief-senses.mjs';
import { KEYS } from './brief-act-core.mjs';
import { SESSION_WAITING_FN } from './brief-session-waiting.mjs';
import { BRIEF_SECURITY_FNS } from './brief-security.mjs';
import { LAST_RUN_FN } from './brief-last-run.mjs';
import { shape, isToastable } from './brief-quiet.mjs';

export { groupKeysOf } from './brief-quiet.mjs';   // brief.js stamps the stable group:<rule> keys it names
export { KEYS };   // the one place a key is built: the rules below and brief-act.js (which rebuilds keys, never parses them) share it

export const RULES = ['scan-failed', 'secrets', 'plain-export-found', 'vault-conflict', 'prod-deploy-error', 'money-late', 'pc-blood', 'quest-red', 'accounts-breached', 'scan-stale', 'scan-unfinished', 'unpushed', 'ci-red', 'session-left-dirty', 'session-waiting', 'money-stale', 'pc-ember', 'dirty', 'money-backup', 'review-waiting', 'reboot-pending', 'money-empty', 'passwords-reused', 'footprint-stale', 'email-2fa-first', 'claude-sync'];
export const SEV_RANK = { high: 0, med: 1, low: 2 };
const CAP = 3, OVERFLOW_MAX = 12;   // items 4 to 12 ride along as brief.overflow
const H = 3600e3, D = 24 * H;
export const STANDING_MS = 72 * H, STANDING_EXEMPT = ['secrets', 'plain-export-found', 'vault-conflict'];   // items unchanged this long step aside; the secrets rule, a plain password export and a vault conflict never do
const SCAN_STALE_MS = 36 * H, DIRTY_MIN = 10, BACKUP_MS = 30 * D, SYNC_STALE_MS = 3 * D;
const QUIET_FROM = 23, QUIET_TO = 8, TOAST_EVERY_MS = 24 * H;

const arr = (x) => (Array.isArray(x) ? x : []);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
const msOf = (t) => { const n = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };
// owner-typed names reach the copy: one line, at most 60 code points (the template binds text only — this is about length)
const name = (s, fallback) => { const t = [...String(s == null ? '' : s).replace(/\s+/g, ' ').trim()].slice(0, 60).join('').trim(); return t || fallback; };
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
const andMore = (n, what) => (n > 0 ? ' and ' + plural(n, 'more ' + what, 'more ' + what + 's') : '');
function ago(t, now) {
  const ms = msOf(t); if (ms === null) return 'age unknown';
  const d = Math.max(0, now - ms);
  return d < H ? Math.max(1, Math.round(d / 60e3)) + ' min ago' : d < D ? Math.round(d / H) + ' h ago' : Math.floor(d / D) + ' d ago';
}
// the worst of several matches, and how many others matched
function worst(list, score) {
  const hits = list.filter((x) => score(x) > 0);
  if (!hits.length) return null;
  const top = hits.reduce((a, b) => (score(b) > score(a) ? b : a));
  return { top, others: hits.length - 1 };
}
const goProject = (p) => ({ kind: 'go', tab: 'projects', projectId: String(p.id) });
const gitOf = (p) => (isObj(p) && isObj(p.metrics) && isObj(p.metrics.git_safety) ? p.metrics.git_safety : {});
const riskOf = (p) => (isObj(p) && isObj(p.metrics) && isObj(p.metrics.risk_security) ? p.metrics.risk_security : {});

// one function per rule, in RULES order: (ctx) → item fields | null
const RULE_FNS = {
  'scan-failed': ({ liveScan, now }) => (isObj(liveScan) && liveScan.state === 'failed'
    ? { key: 'scan-failed:' + (liveScan.endedAt || 'unknown'), severity: 'high', text: 'The last scan failed' + (liveScan.code != null ? ' (exit ' + liveScan.code + ')' : ''),
      why: 'Everything below may be out of date until a scan succeeds.', source: 'scan-run', age: 'scan run ' + ago(liveScan.endedAt, now), action: { kind: 'scan' } } : null),

  secrets: ({ projects, scanAge }) => {
    const w = worst(projects, (p) => num(riskOf(p).secrets_found)); if (!w) return null;
    // the filtered file count only (batch 12): test, mock and fixture hits are reported apart (`secrets_in_tests`) and never reach this row
    const n = num(riskOf(w.top).secrets_found), capped = riskOf(w.top).secret_files_capped === true;
    return { key: 'secrets:' + w.top.id + ':' + n, severity: 'high', text: name(w.top.name, w.top.id) + ' has ' + n + (capped ? '+' : '') + (n === 1 && !capped ? ' file' : ' files') + ' with secrets in plain sight' + andMore(w.others, 'project'),
      why: 'Anyone who can read the repo can read them — rotate, then remove.', source: 'scan', age: scanAge, action: goProject(w.top), others: w.others, subject: String(w.top.id) };
  },

  'money-late': ({ money }) => {
    const late = arr(isObj(money) && money.obligations).filter((o) => isObj(o) && o.status === 'late');
    if (!late.length) return null;
    const o = late[0];
    return { key: 'money-late:' + o.id + ':' + (o.due || ''), severity: 'high', text: name(o.name, 'A bill') + ' is ' + (o.dueLabel || 'late') + andMore(late.length - 1, 'late bill'),
      why: 'It still counts against your breathing room until it is paid.', source: 'money', age: 'live', action: { kind: 'go', tab: 'money', sub: 'runway' }, others: late.length - 1, subject: String(o.id) };
  },

  'pc-blood': ({ organs, pcAge }) => organRule(organs, 'blood', 'high', pcAge, 'PC health marks it critical.'),

  'quest-red': ({ quests, scanAge }) => {
    const red = quests.filter((q) => isObj(q) && q.tier === 'red' && q.status !== 'done');
    if (!red.length) return null;
    return { key: KEYS.questRed(red[0].id), severity: 'high', text: name(red[0].title, 'A critical quest') + andMore(red.length - 1, 'critical quest'),
      why: 'The scan marks it critical.', source: 'scan', age: scanAge, action: { kind: 'go', tab: 'tasks' }, others: red.length - 1, subject: String(red[0].id) };
  },

  'scan-stale': ({ scanMs, scanDay, now }) => {
    if (scanMs === null || now - scanMs <= SCAN_STALE_MS) return null;
    const days = Math.floor((now - scanMs) / D);
    return { key: 'scan-stale:' + scanDay, severity: 'med', text: 'Scan data is ' + (days >= 1 ? plural(days, 'day') + ' old' : 'more than a day old'),
      why: 'Projects, quests and risks are as of ' + scanDay + '.', source: 'scan', age: 'scan ' + ago(new Date(scanMs).toISOString(), now), action: { kind: 'scan' } };
  },

  unpushed: ({ projects, scanAge }) => {
    // batch 12: the count covers every local branch (unpushed_commits); a scan from before it falls back to the current branch's ahead
    const count = (g) => (Number.isFinite(g.unpushed_commits) ? (g.unpushed ? g.unpushed_commits : 0) : (num(g.ahead) || (g.unpushed ? 1 : 0)));
    const w = worst(projects, (p) => count(gitOf(p))); if (!w) return null;
    const n = count(gitOf(w.top));
    return { key: 'unpushed:' + w.top.id + ':' + n, severity: 'med', text: name(w.top.name, w.top.id) + ' has ' + (n ? plural(n, 'commit') : 'work') + ' not pushed' + andMore(w.others, 'project'),
      why: 'Until it is pushed it lives on this disk only.', source: 'scan', age: scanAge, action: goProject(w.top), others: w.others, subject: String(w.top.id) };
  },

  'money-stale': ({ money }) => {
    const stale = arr(isObj(money) && money.accounts).filter((a) => isObj(a) && a.stale === true);
    if (!stale.length) return null;
    const a = stale[0];
    return { key: KEYS.moneyStale(a.id, a.anchorAt), severity: 'med', text: 'Confirm ' + name(a.name, 'an account') + ' — last confirmed ' + (a.confirmed || 'a while ago') + andMore(stale.length - 1, 'account'),
      why: 'Breathing room uses an estimate until you do.', source: 'money', age: 'live', action: { kind: 'go', tab: 'money', sub: 'today' }, others: stale.length - 1, subject: String(a.id) };
  },

  'pc-ember': ({ organs, pcAge }) => organRule(organs, 'ember', 'med', pcAge, 'PC health flags it.'),

  dirty: ({ projects, scanAge, sessionDirtyIds }) => {
    // a project the session-left-dirty sense already names is not said twice
    const w = worst(projects.filter((p) => !(sessionDirtyIds && sessionDirtyIds.has(String(p.id)))), (p) => { const n = num(gitOf(p).dirty); return n >= DIRTY_MIN ? n : 0; }); if (!w) return null;
    const n = num(gitOf(w.top).dirty);
    return { key: 'dirty:' + w.top.id + ':' + n, severity: 'low', text: name(w.top.name, w.top.id) + ' has ' + n + ' uncommitted files' + andMore(w.others, 'project'),
      why: 'Commit or stash them before they grow.', source: 'scan', age: scanAge, action: goProject(w.top), others: w.others, subject: String(w.top.id) };
  },

  'money-backup': ({ money, moneyMeta, now }) => {
    if (!isObj(money) || money.hasAccounts !== true) return null;
    const last = isObj(moneyMeta) ? msOf(moneyMeta.lastExportAt) : null;
    if (last !== null && now - last <= BACKUP_MS) return null;
    return { key: 'money-backup:' + (last === null ? 'never' : new Date(last).toISOString().slice(0, 10)), severity: 'low',
      text: last === null ? 'Money has never been exported' : 'Money has no backup in 30 days',
      why: 'It lives only on this PC — Export writes a copy you can keep.', source: 'money', age: last === null ? 'never exported' : 'exported ' + ago(new Date(last).toISOString(), now), action: { kind: 'go', tab: 'money', sub: 'today' } };
  },

  'claude-sync': ({ hub, now }) => {
    if (!isObj(hub) || typeof hub.webCount !== 'number') return null;   // the Hub didn't answer: can't tell, so say nothing
    const last = msOf(hub.lastSyncAt);
    if (hub.webCount > 0 && last !== null && now - last <= SYNC_STALE_MS) return null;
    if (hub.webCount > 0 && last === null) return null;   // chats are indexed but the time is unknown: no claim
    return { key: 'claude-sync:' + hub.webCount + ':' + (last === null ? 'never' : new Date(last).toISOString().slice(0, 10)), severity: 'low',
      text: "claude.ai chats aren't syncing",
      why: hub.webCount === 0 ? 'None are indexed yet — turn on Sync claude.ai in the browser extension.' : 'The last sync was ' + ago(hub.lastSyncAt, now) + '; keep a claude.ai tab open.',
      source: 'claude', age: last === null ? 'never synced' : 'synced ' + ago(hub.lastSyncAt, now), action: { kind: 'go', tab: 'claude', sub: 'chats' } };
  },
};

// batch 12 dish 4: one critical memory sample is a moment, not a fact (the scan itself loads the PC). The memory organ may say 'blood' only when two
// samples agree: the scan's and a live reading, or two live readings. Otherwise it is 'ember'. The restart organ is the reboot-pending rule's, so
// pc-ember skips it. Pure: the live samples (newest first) come in as input; none = no agreement possible.
const LIVE_FRESH_MS = 6 * 3600e3;
const memCritical = (x) => isObj(x) && ((typeof x.availMB === 'number' && x.availMB < 1024) || (typeof x.commitPct === 'number' && x.commitPct > 90));
const AGREE_WINDOW_MS = 30 * 60e3;   // a live reading backs the scan's own sample only when it was taken close to the scan
function effectiveOrgans(organs, live, now, scanAtMs) {
  const fresh = arr(live).filter((x) => isObj(x) && msOf(x.at) !== null && now - msOf(x.at) <= LIVE_FRESH_MS).sort((a, b) => msOf(b.at) - msOf(a.at));
  const twoLive = fresh.length >= 2 && memCritical(fresh[0]) && memCritical(fresh[1]);
  const backsScan = fresh.length > 0 && memCritical(fresh[0]) && scanAtMs !== null && Math.abs(msOf(fresh[0].at) - scanAtMs) <= AGREE_WINDOW_MS;
  const out = [];
  let sawRam = false;
  for (const o of organs) {
    if (!isObj(o)) continue;
    if (o.id === 'restart') continue;
    if (o.id === 'ram') {
      sawRam = true;
      if (o.status === 'blood' && !backsScan && !twoLive) { out.push({ ...o, status: 'ember' }); continue; }
      if (o.status !== 'blood' && twoLive) { out.push({ ...o, status: 'blood', diagnosis: fresh[0].availMB < 1024 ? (Math.round((fresh[0].availMB / 1024) * 10) / 10) + ' GB of memory available · two live readings agree' : 'Memory commit charge is over 90% · two live readings agree' }); continue; }
    }
    out.push(o);
  }
  if (!sawRam && twoLive) out.push({ id: 'ram', label: 'Memory', status: 'blood', diagnosis: 'Memory is nearly all in use · two live readings agree' });
  return out;
}

function organRule(organs, status, severity, pcAge, why) {
  const hit = organs.filter((o) => isObj(o) && o.status === status);
  if (!hit.length) return null;
  const o = hit[0];
  return { key: 'pc-' + status + ':' + o.id, severity, text: name(o.label, 'PC') + ': ' + name(o.diagnosis, 'needs a look') + andMore(hit.length - 1, 'issue'),
    why, source: 'pc-health', age: pcAge, action: { kind: 'go', tab: 'system', sub: 'machine' }, others: hit.length - 1, subject: String(o.id) };
}

Object.assign(RULE_FNS, SENSE_FNS, SESSION_WAITING_FN, BRIEF_SECURITY_FNS, LAST_RUN_FN);   // the six senses (brief-senses.mjs) run through the same loop, in RULES order

// batch 8: which thing a row is about (a project id, a bill id, a quest id), so the ledger can tell "the same thing, a new value" from "a different thing".
// IN MEMORY ONLY: brief.js strips it before data/brief.json is written. A rule with no named thing says ''. Never parsed out of the key.
const SUBJECT_MAX = 120;
const subjectOf = (it) => (typeof it.subject === 'string' ? [...it.subject].slice(0, SUBJECT_MAX).join('') : '');

export function computeBrief(inputs, opts) {
  const i = isObj(inputs) ? inputs : {};
  const o = isObj(opts) ? opts : {};
  const nowD = o.now instanceof Date ? o.now : new Date(0);
  const now = nowD.getTime();
  const dismissed = new Set(arr(o.dismissed).map(String));
  const seen = isObj(o.firstSeen) ? o.firstSeen : {};
  const scan = isObj(i.scan) ? i.scan : null;
  const scanMs = scan && isObj(scan.scan) ? msOf(scan.scan.date) : null;
  const ctx = {
    now, liveScan: i.liveScan, money: i.money, moneyMeta: i.moneyMeta, hub: i.hub,
    projects: arr(scan && scan.projects).filter(isObj), quests: arr(scan && scan.quests),
    organs: effectiveOrgans(arr(isObj(i.pc) && i.pc.organs), i.machineLive, now, isObj(i.pc) ? (msOf(i.pc.scanned_at_utc) ?? msOf(i.pc.scanned_at)) : null), scanMs, scanDay: scanMs === null ? '' : new Date(scanMs).toISOString().slice(0, 10),
    scanAge: scanMs === null ? 'scan age unknown' : 'scan ' + ago(new Date(scanMs).toISOString(), now),
    pcAge: isObj(i.pc) ? 'pc-health ' + ago(i.pc.scanned_at, now) : 'pc-health age unknown',
    github: i.github, vercel: i.vercel, pcDetail: i.pcDetail, machineLive: i.machineLive, sessions: i.sessions, sessionTurns: i.sessionTurns, hubProjects: i.hubProjects, docsRoot: i.docsRoot, sessionBoard: i.sessionBoard, security: i.security, lastRun: i.lastRun,
  };
  try {
    ctx.sessionDirtyIds = sessionDirtyProjectIds(ctx);
    // a dismissed session item hides only the project it named; the ones it folded into "and N more" speak again as 'dirty'
    const sess = RULE_FNS['session-left-dirty'](ctx);
    if (sess && dismissed.has(sess.key)) { const named = sessionNamedProjectId(ctx); ctx.sessionDirtyIds = new Set(named === null ? [] : [named]); }
  } catch { ctx.sessionDirtyIds = new Set(); }
  const all = [];
  for (const rule of RULES) {
    let it = null;
    try { it = RULE_FNS[rule](ctx); } catch { it = null; }   // a malformed input skips its rule, never the brief
    if (it && !dismissed.has(it.key)) all.push({ key: it.key, rule, severity: it.severity, text: it.text, why: it.why, source: it.source, age: it.age, action: it.action, count: Math.max(0, Math.floor(num(it.others))), subject: subjectOf(it) });
  }
  // stable: severity first, rule order within a severity (all[] is already in rule order)
  all.sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]);
  const errors = arr(i.errors).filter((e) => isObj(e) && typeof e.source === 'string' && typeof e.error === 'string').map((e) => ({ source: e.source, error: e.error }));
  // standing: unchanged for 72 h (the exact key's first time), not a security item; a dismissed key is already out of all[], so it never counts
  const fresh = [], standing = [];
  for (const it of all) {
    const f = STANDING_EXEMPT.includes(it.rule) || !isObj(seen[it.key]) ? null : msOf(seen[it.key].first);
    if (f !== null && now - f >= STANDING_MS) standing.push({ ...it, since: new Date(f).toISOString() }); else fresh.push(it);
  }
  // batch 6: group fields, the cap-one aged slot and the quiet lane (brief-quiet.mjs); fresh keeps its length and order
  const q = shape({ fresh, standing, now, firstSeen: seen, quietInputs: i.quiet, money: i.money, cap: CAP });
  return { v: 1, generatedAt: nowD.toISOString(), items: q.fresh.slice(0, CAP).concat(q.aged ? [q.aged] : []), more: Math.max(0, q.fresh.length - CAP), overflow: q.fresh.slice(CAP, OVERFLOW_MAX), standing: q.standing, quiet: q.quiet, errors };
}

export function shouldToast(brief, state, now) {
  const t = now instanceof Date ? now.getTime() : 0;
  const prev = isObj(state) && isObj(state.toasted) ? state.toasted : {};
  const toasted = {};
  for (const [k, v] of Object.entries(prev)) { const ms = msOf(v); if (ms !== null && t - ms < TOAST_EVERY_MS) toasted[k] = v; }
  const prevTop = isObj(state) && typeof state.lastTop === 'string' ? state.lastTop : null;
  const next = { dismissed: arr(isObj(state) && state.dismissed), toasted, lastTop: prevTop };
  const top = isObj(brief) ? arr(brief.items)[0] : null;
  const hour = now.getHours();
  // quiet hours: nothing, and nothing recorded — a high item that appears at 23:30 is still "new" at 08:00
  if (hour >= QUIET_FROM || hour < QUIET_TO) return { toast: null, state: next };
  // an aged row (re-admitted from standing, batch 6) is never the top that can toast or set lastTop: it counts as no top
  const head = isObj(top) && isToastable(top) ? top : null;
  next.lastTop = head ? head.key : null;
  if (!head || head.severity !== 'high') return { toast: null, state: next };
  // change-only: the same thing staying on top never re-toasts (no daily nag); a flapping pair toasts once each per 24 h
  if (head.key === prevTop || toasted[head.key]) return { toast: null, state: next };
  toasted[head.key] = now.toISOString();
  return { toast: head, state: next };
}
