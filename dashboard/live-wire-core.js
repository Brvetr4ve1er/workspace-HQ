// Live wire, the rules (CONTRACT "Live wire"): what each Claude Code session is doing, worked out from its hook events.
// PURE: no IO, no clock, no randomness. dashboard/live-wire.js holds the state, hands in the time and answers the relay.
//
//   emptyState(salt?)              a fresh state; the salt makes the session refs unguessable from a session id
//   reduce(state, ev, now)         one event → the next state (junk → the same state object)
//     ev = { event, session, tool?, agent?, source?, hint?:'test', ih?, project?:{id,name}|null, ask?:<12 hex>, held?:boolean }
//     PermissionRequest carries `ask` (the ref its answer will use); held:false = shown as waiting, not answerable here
//   closeAsk(state, ref, now, how) 'allow' | 'deny' | 'gone' (the caller went away) | 'expired' (still open in its terminal)
//   prune(state, now)              quiet after 30 min (a prompt or a question: 2 h), dropped 2 h later, or 12 h after the last event
//   crew(state, {now})             the sessions a page may see (≤24): never a session id, a path or a command
//   live(state, now)               main side only, for the sessions board
//   findAsk(state, ref)            { ref, tool, since, held, session:<session ref>, project } | null
//   projectFor(cwd, projects)      the deepest project whose folder holds cwd | null
//   cleanEvent(body)               a hook body → the checked fields | null
//
// `waiting` = a permission prompt is open. It is kept beside what the main line was doing (`base`), so closing the
// prompt brings that back. An ask the app no longer holds (9 minutes passed) stays open in the terminal: the session
// keeps saying `waiting`, without an `ask` to press.
'use strict';
const crypto = require('node:crypto');
const path = require('node:path');

const MIN = 60e3, HOUR = 3600e3;
const QUIET_AFTER = 30 * MIN, IDLE_DROP = 2 * HOUR, DROP = 12 * HOUR;
const HELPER_WINDOW = 2 * MIN;
const LATE = 5e3;              // hooks run async: an event may arrive this much after one that came later
const MAX_SESSIONS = 200, SHOWN = 24, MAX_AGENTS = 64, MAX_CALLS = 64;
const EVENTS = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop', 'SessionEnd']);
const READING = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'NotebookRead']);
const TYPING = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const QUESTIONS = new Set(['AskUserQuestion', 'ExitPlanMode']);   // answered in the terminal only
const NEEDS_OWNER = new Set(['waiting', 'question']);
const ID_RE = /^[\w.:-]{1,128}$/;
const IH_RE = /^[0-9a-f]{16}$/;
const REF_RE = /^[0-9a-f]{12}$/;
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;   // control, bidi and zero-width characters

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x, max) => (typeof x === 'string' && x.length > 0 && x.length <= max && !UNSEEN.test(x) ? x : undefined);
const match = (x, re) => (typeof x === 'string' && re.test(x) ? x : undefined);
const iso = (t) => new Date(t).toISOString();
const isQuestion = (tool) => QUESTIONS.has(tool);

function cleanEvent(b) {
  if (!isObj(b) || !EVENTS.has(b.event)) return null;
  const session = match(b.session, ID_RE);
  if (!session) return null;
  return {
    event: b.event, session, cwd: text(b.cwd, 4096), tool: text(b.tool, 200), agent: match(b.agent, ID_RE),
    source: text(b.source, 40), hint: b.hint === 'test' ? 'test' : undefined, ih: match(b.ih, IH_RE),
  };
}

function emptyState(salt = '') {
  return { salt: String(salt), sessions: new Map(), ended: new Map() };
}

const refOf = (state, id) => crypto.createHash('sha256').update(state.salt + '\0' + id).digest('hex').slice(0, 12);

function doingOf(tool, hint) {
  if (isQuestion(tool)) return 'question';
  if (hint === 'test') return 'testing';
  if (READING.has(tool)) return 'reading';
  if (TYPING.has(tool)) return 'typing';
  return 'running';
}

// What the session shows now; `since` moves only when that changes.
function settle(s, now) {
  let doing = s.asks.length ? 'waiting' : s.base;
  let at = now;
  if (!NEEDS_OWNER.has(doing) && doing !== 'done' && now - s.lastAt >= QUIET_AFTER) { doing = 'quiet'; at = s.lastAt + QUIET_AFTER; }
  // Esc or a closed terminal sends nothing: after 2 h a prompt is no longer claimed to be open
  if (NEEDS_OWNER.has(doing) && now - s.lastAt >= IDLE_DROP) { s.asks = []; s.base = 'quiet'; doing = 'quiet'; at = s.lastAt + IDLE_DROP; }
  if (doing !== s.doing) { s.doing = doing; s.since = at; }
  return s;
}

const copy = (s) => ({ ...s, agents: new Map(s.agents), asks: s.asks.slice(), calls: new Map(s.calls), early: new Map(s.early) });
const capMap = (m, max) => { while (m.size > max) m.delete(m.keys().next().value); };

function withSession(state, s) {
  const sessions = new Map(state.sessions);
  sessions.set(s.id, s);
  if (sessions.size > MAX_SESSIONS) {
    let out = null;
    for (const x of sessions.values()) {
      if (x.id === s.id) continue;
      const kept = x.asks.length ? 1 : 0, best = out && out.asks.length ? 1 : 0;
      if (!out || kept < best || (kept === best && x.lastAt < out.lastAt)) out = x;
    }
    sessions.delete(out.id);
  }
  return { ...state, sessions };
}

function reduce(state, raw, now) {
  const ev = cleanEvent(raw);
  if (!ev || !Number.isFinite(now)) return state;
  const { event, tool, agent, ih } = ev;
  if (event === 'PermissionRequest' && (!tool || !match(raw.ask, REF_RE))) return state;

  if (event === 'SessionEnd' && !agent) {
    const sessions = new Map(state.sessions);
    sessions.delete(ev.session);
    const ended = new Map(state.ended);
    ended.delete(ev.session);
    ended.set(ev.session, now);
    capMap(ended, MAX_SESSIONS);
    return { ...state, sessions, ended };
  }
  const endedAt = state.ended.get(ev.session);
  // a late event must not bring a closed session back; reopening it at once (--resume) must
  if (endedAt !== undefined && now - endedAt < LATE && !(event === 'SessionStart' && ev.source === 'resume')) return state;
  if (endedAt !== undefined) { const ended = new Map(state.ended); ended.delete(ev.session); state = { ...state, ended }; }

  const old = state.sessions.get(ev.session);
  const s = old ? copy(old) : {
    id: ev.session, ref: refOf(state, ev.session), projectId: null, project: '',
    base: agent ? 'running' : 'done', doing: null, since: now, lastAt: now, stoppedAt: null,
    agents: new Map(),   // helper id → last seen
    asks: [],            // open permission prompts, oldest first
    calls: new Map(),    // main line: ih → started and not finished yet
    early: new Map(),    // main line: ih → when its end arrived before its start
  };
  s.lastAt = Math.max(s.lastAt, now);
  if (agent) { s.agents.delete(agent); s.agents.set(agent, now); capMap(s.agents, MAX_AGENTS); }
  if ((!agent || !old) && raw.project !== undefined) {
    const p = isObj(raw.project) && match(raw.project.id, /^[\w.-]{1,80}$/) ? raw.project : null;
    s.projectId = p ? p.id : null;
    s.project = p && typeof p.name === 'string' ? p.name.replace(new RegExp(UNSEEN, 'gu'), ' ').trim().slice(0, 80) : '';
  }

  const finished = event === 'PostToolUse' || event === 'PostToolUseFailure';
  if (finished && ih) {   // one end closes one ask: two helpers may ask for the same thing
    const same = s.asks.findIndex((a) => a.ih === ih && a.agent === agent), i = same >= 0 ? same : s.asks.findIndex((a) => a.ih === ih);
    if (i >= 0) s.asks.splice(i, 1);
  }
  if (event === 'PermissionRequest') {
    const question = isQuestion(tool);
    if (question && !agent) s.base = 'question';
    else if (!s.asks.some((a) => a.ref === raw.ask)) {
      if (!agent) s.base = doingOf(tool, ev.hint);
      s.asks.push({ ref: raw.ask, tool, since: now, ih, main: !agent, agent, project: s.project, held: raw.held !== false && !question, after: doingOf(tool, ev.hint) });
    }
  } else if (!agent) {
    if (event === 'SessionStart') {
      if (!(old && ev.source === 'compact')) { s.base = 'done'; s.asks = []; }   // compacting happens in the middle of work
    } else if (event === 'UserPromptSubmit' || event === 'Stop') {
      s.base = event === 'Stop' ? 'done' : 'thinking';
      s.stoppedAt = event === 'Stop' ? now : null;
      s.asks = s.asks.filter((a) => !a.main);   // a background helper may still be asking
      s.calls.clear();
    } else if (event === 'PreToolUse') {
      const at = ih === undefined ? undefined : s.early.get(ih);
      s.early.delete(ih);
      if (at === undefined || now - at >= LATE) {   // else its end is already here: nothing is running
        if (ih) { s.calls.set(ih, (s.calls.get(ih) || 0) + 1); capMap(s.calls, MAX_CALLS); }
        s.base = doingOf(tool, ev.hint);
      }
    } else if (finished) {
      const open = ih ? s.calls.get(ih) || 0 : 0;
      if (open > 1) s.calls.set(ih, open - 1);
      else if (open === 1) s.calls.delete(ih);
      else if (ih) { s.early.set(ih, now); capMap(s.early, MAX_CALLS); }
      if (s.stoppedAt === null || now - s.stoppedAt >= LATE) s.base = 'thinking';   // else a late end after Stop
    }
  }
  return withSession(state, settle(s, now));
}

function closeAsk(state, ref, now, how) {
  for (const old of state.sessions.values()) {
    const i = old.asks.findIndex((a) => a.ref === ref);
    if (i < 0) continue;
    const s = copy(old), ask = s.asks[i];
    if (how === 'expired') s.asks[i] = { ...ask, held: false };
    else {
      s.asks.splice(i, 1);
      if (ask.main && how === 'allow') s.base = ask.after;
      if (ask.main && how === 'gone') { s.base = 'done'; s.calls.delete(ask.ih); }   // Esc in the terminal: the turn stopped, and no hook says so
      if (ask.main && how === 'deny') { s.base = 'thinking'; s.calls.delete(ask.ih); }
    }
    return withSession(state, settle(s, now));
  }
  return state;
}

function prune(state, now) {
  const sessions = new Map();
  for (const old of state.sessions.values()) {
    if (now - old.lastAt >= DROP) continue;
    const s = settle(copy(old), now);
    if ((s.doing === 'done' || s.doing === 'quiet') && now - Math.max(s.since, s.lastAt) >= IDLE_DROP) continue;
    for (const [id, t] of s.agents) if (now - t >= HELPER_WINDOW) s.agents.delete(id);
    for (const [ih, t] of s.early) if (now - t >= LATE) s.early.delete(ih);
    sessions.set(s.id, s);
  }
  const ended = new Map([...state.ended].filter(([, t]) => now - t < LATE));
  return { ...state, sessions, ended };
}

function crew(state, { now }) {
  const rank = (s) => (NEEDS_OWNER.has(s.doing) ? 0 : 1);
  return [...prune(state, now).sessions.values()]
    .sort((a, b) => rank(a) - rank(b) || b.lastAt - a.lastAt || (a.ref < b.ref ? -1 : 1))
    .slice(0, SHOWN)
    .map((s) => {
      const ask = s.asks.find((a) => a.held);
      return {
        ref: s.ref, projectId: s.projectId, project: s.project, doing: s.doing, since: iso(s.since), lastAt: iso(s.lastAt), helpers: s.agents.size,
        ...(ask ? { ask: { ref: ask.ref, tool: ask.tool.slice(0, 40), since: iso(ask.since) } } : {}),
      };
    });
}

function live(state, now) {
  return [...prune(state, now).sessions.values()].map((s) => ({
    sessionId: s.id, projectId: s.projectId, doing: s.doing, since: iso(s.since), lastAt: iso(s.lastAt), asking: s.asks.length > 0,
  }));
}

function findAsk(state, ref) {
  for (const s of state.sessions.values()) {
    const a = s.asks.find((x) => x.ref === ref);
    if (a) return { ref: a.ref, tool: a.tool, since: a.since, held: a.held, session: s.ref, project: a.project };   // the project it was asked in: a later event cannot rename it
  }
  return null;
}

// Windows style paths: either slash, any case. Others: exactly as written.
function normal(p) {
  if (typeof p !== 'string' || !p) return null;
  if (/^[a-z]:[\\/]/i.test(p) || /^[\\/]{2}[^\\/]/.test(p)) return path.win32.normalize(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return p.startsWith('/') ? path.posix.normalize(p).replace(/\/+$/, '') : null;
}

function projectFor(cwd, projects) {
  const at = normal(cwd);
  if (at === null || !Array.isArray(projects)) return null;
  let best = null, depth = -1;
  for (const p of projects) {
    const dir = isObj(p) ? normal(p.path) : null;
    if (dir === null || dir.length <= depth || !(at + '/').startsWith(dir + '/')) continue;
    best = p; depth = dir.length;
  }
  return best ? { id: best.id, name: best.name } : null;
}

module.exports = { emptyState, cleanEvent, reduce, closeAsk, prune, crew, live, findAsk, projectFor, doingOf, isQuestion, MAX_SESSIONS, SHOWN };
