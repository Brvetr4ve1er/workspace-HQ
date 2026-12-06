// The Brief's 'scan-unfinished' rule: the last scan run did not finish. PURE: no IO, no clock (ctx.now is passed in).
//
//   LAST_RUN_FN = { 'scan-unfinished': (ctx) => item fields | null }   same contract as SENSE_FNS in brief-senses.mjs;
//     brief-core.mjs Object.assigns it into RULE_FNS and lists 'scan-unfinished' right after 'scan-stale' in RULES.
//   readLastRun(doc) → null | { startedAt, updatedAt, state, end, by, total, notRun, failed }   a validated, name-free view of data/.last-run.json
//     (written only by run-pipeline.ps1 through tools/pipeline-steps.ps1, CONTRACT 2026-12-06). Step NAMES never leave this file: the Brief says counts.
//
// Fires when the record says a hard step failed or timed out and the rest did not run (state 'failed'), or when a run says it is still
// 'running' but has written nothing for 45 minutes (the process died: power off, a killed window). A finished run, a run that is plainly
// still going, a missing or damaged file: silent. Severity med. The key carries the run's start time, so a new run is a new row.
const arr = (x) => (Array.isArray(x) ? x : []);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const msOf = (t) => { const n = typeof t === 'string' ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

export const QUIET_MS = 45 * 60e3;   // a running record this old with no write is a dead run (a step is capped at 15 minutes, the record is rewritten every 30 s)

export function readLastRun(doc) {
  if (!isObj(doc) || doc.v !== 1 || typeof doc.startedAt !== 'string' || msOf(doc.startedAt) === null) return null;
  if (doc.state !== 'running' && doc.state !== 'done' && doc.state !== 'failed') return null;
  const steps = arr(doc.steps).filter(isObj);
  return {
    startedAt: doc.startedAt,
    updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : doc.startedAt,
    state: doc.state, end: doc.end === true, by: doc.by === 'app' ? 'app' : 'nightly',
    total: steps.length,
    notRun: steps.filter((s) => s.status === 'pending' || s.status === 'running').length,
    failed: steps.filter((s) => s.status === 'failed' || s.status === 'timeout').length,
  };
}

export const LAST_RUN_FN = {
  'scan-unfinished': ({ lastRun, now }) => {
    const r = readLastRun(lastRun);
    if (!r) return null;
    const who = r.by === 'app' ? 'The last scan' : 'The last nightly scan';
    if (r.state === 'failed') {
      return {
        key: 'scan-unfinished:' + r.startedAt, severity: 'med',
        text: who + ' did not finish' + (r.notRun > 0 ? ' (' + plural(r.notRun, 'step') + ' did not run)' : ''),
        why: 'A required step failed and the run stopped there. Projects, quests and risks are as of the scan before it.',
        source: 'scan-run', age: 'run started ' + new Date(msOf(r.startedAt)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
        action: { kind: 'scan' }, others: 0,
      };
    }
    if (r.state === 'running' && !r.end) {
      const last = msOf(r.updatedAt);
      if (last === null || !(now >= last) || now - last < QUIET_MS) return null;
      return {
        key: 'scan-unfinished:' + r.startedAt, severity: 'med',
        text: who + ' did not finish' + (r.notRun > 0 ? ' (' + plural(r.notRun, 'step') + ' did not run)' : ''),
        why: 'It started, then went quiet for ' + Math.floor((now - last) / 60e3) + ' minutes; the process most likely stopped. Data may be older than it looks.',
        source: 'scan-run', age: 'run started ' + new Date(msOf(r.startedAt)).toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
        action: { kind: 'scan' }, others: 0,
      };
    }
    return null;
  },
};
