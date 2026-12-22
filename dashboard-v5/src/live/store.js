// The live model behind the design. `model` exposes the same names the Claude
// Design prototype read from its fixture file (P0, T0, IDEAS, AUTOS…), filled
// from window.DATA, plus at(offset) for the time machine. `live` holds what
// arrives over window.hq after boot (sessions, captures, social, dev servers,
// casts, scan state, UI prefs, machine vitals, local-model replies); every
// change calls the listeners so the screen re-renders.
//
// Main reloads the window after most writes, so "what is running" can't live
// only in memory: start() hydrates dev servers, casts and the scan from
// hq.liveState() and then follows the push channels. A push that lands before
// the hydrate reply is newer than it and wins.
//
// window.hq is feature-detected everywhere: the dev harness runs without the
// preload, and then the screen is read-only with a stated reason.
import * as A from './adapter.mjs';
import { createCosmosSlice, emptyCosmos } from './cosmos-slice.mjs';
import { createSecuritySlice, emptySecurity } from './security-slice.mjs';   // Security space (batch 4): read on arrival, never at boot
import { createVisibilityGate } from './visibility-gate.mjs';
import { createTodaySlice, emptyToday } from './today-slice.mjs';   // Home › Where today went: read once per arrival, no push
import * as C from './catalog.mjs';

const arr = (x) => (Array.isArray(x) ? x : []);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// ms epoch from a number or an ISO string; null when neither parses
const msOf = (t) => (typeof t === 'number' && Number.isFinite(t) ? t : Date.parse(t) || null);

export function createStore(DATA, hq) {
  DATA = DATA || {};
  const snaps = arr(DATA.scans).map(A.snapshot);
  if (!snaps.length && DATA.latest) snaps.push(A.snapshot(DATA.latest));
  const EMPTY = A.snapshot({});
  const N = snaps.length;
  const at = (off) => snaps[N - 1 - Math.max(0, Math.min(off, N - 1))] || EMPTY;
  const metricAt = (name, off) => {
    const i = N - 1 - off;
    return i < 0 || i >= N ? 0 : A.metric(snaps[i], name, snaps[i - 1]);
  };
  const auto = A.automations(DATA.spellbook, DATA.telemetry);
  // spell id → catalog row, so a cast that arrives without a name still reads as one
  const spellRow = new Map(auto.INTERACTIVE.concat(auto.AUTOS).map((a) => [a.id, a]));
  // sessions map cwd → project against everything pname()/proj() can resolve
  const PROJS = at(0).P0.concat(at(0).archived);

  const live = {
    sessions: [], sessionOut: {},
    dev: {}, machine: null, browserNow: null,
    llm: null, casts: {},
    money: { view: null, error: '', loaded: false },
    cosmos: emptyCosmos(),
    security: emptySecurity(),   // Security space: the last hq:security:read answer (names and flags only; read on arrival, never at boot)
    today: emptyToday(),   // Home › Where today went: the day main last built per offset (hq:today:read)
    brief: { brief: null, error: '', loaded: false },   // Operator Brief: the last brief main computed (hq:brief:*)   // money space: last view from hq:money:* (main owns the data)
    board: { board: null, error: '', loaded: false },   // Sessions board: the last board main built (hq:sessions-board:*)
    delivery: { byProject: {}, error: '', loaded: false },   // Client delivery: the last card main built per project (hq:delivery:*)
    pcHealth: null,   // a fresher pc-health sidecar than the baked DATA.pcHealth (refreshMachine)
    github: null,     // a fresher data/github.json than the baked DATA.github (refreshGithub)
    accounts: null,   // a fresher data/accounts.json than the baked DATA.accounts (refreshAccounts)
    scan: null,       // {state:'idle'|'running'|'done'|'failed', startedAt, endedAt, code, error?}
    uiPrefs: null,    // {theme, resolved, reduceMotion} shared by every window
    claudeLib: { projects: null, convs: null, convsMore: false, filters: {}, q: '', hits: null, docHits: null, doc: null, noTerms: false, thread: null, stats: null, byHq: {}, pageErr: {}, statsErr: null, error: null, busy: false },   // Claude library (H2): Hub rows, raw; vals map them via adapter hub*()
    claudeChat: { turns: [] },   // Claude Hub H3: in-app chat turns, newest last (chatReduce)
    claudeHub: null,  // hq.claudeHub.health() / the hq:claude-hub:event push (null until the first answer); logic/claude-hub.js reads it
  };

  // machine() is pure; memoise on the source object so the getters below stay cheap
  let machSrc, machVal;
  const mach = () => {
    const src = live.pcHealth || DATA.pcHealth;
    if (src !== machSrc || !machVal) { machSrc = src; machVal = A.machine(src); }
    return machVal;
  };
  let ghSrc, ghVal;
  const gh = () => {
    const src = live.github || DATA.github;
    if (src !== ghSrc || !ghVal) { ghSrc = src; ghVal = A.github(src); }
    return ghVal;
  };
  let acSrc, acVal;
  const acc = () => {
    const src = live.accounts || DATA.accounts;
    if (src !== acSrc || !acVal) { acSrc = src; acVal = A.accounts(src); }
    return acVal;
  };

  const model = {
    ...C, fmtD: A.fmtD, fileUrl: A.fileUrl,
    N, maxOff: Math.max(0, N - 1), at, metricAt, hasData: N > 0,
    dayAt: (off) => at(off).day || new Date(),
    get P0() { return at(0).P0; }, get T0() { return at(0).T0; }, get IDEAS() { return at(0).IDEAS; }, get ACH() { return at(0).ACH; },
    AUTOS: auto.AUTOS, INTERACTIVE: auto.INTERACTIVE, autoCounts: auto.counts,
    LIBRARY: auto.LIBRARY, SCHEDULED: auto.SCHEDULED, INITIAL_RUNS: auto.RUNS, autoTotal: auto.total,
    get ISSUES() { return mach().ISSUES; }, get VITALS() { return mach().VITALS; },
    get pcScannedAt() { return mach().scannedAt; }, get pcHost() { return mach().host; }, get MACHINE() { return mach().DETAIL; }, get pcRaw() { return mach().RAW; },
    get GITHUB() { return gh(); },
    get ACCOUNTS() { return acc(); },
    get CLUTTER() { return A.clutter(at(0).inventory); },
    get VAULTS() { return A.vaults(at(0).inventory); },
    get SITES() { return A.sites(at(0).browser); },
    get LEARN() { const P = at(0).P0; return at(0).learnings.map((l) => [l.text, (P.find((p) => p.id === l.proj) || {}).name || '', l.at ? A.fmtD(new Date(Date.parse(l.at))) : '']); },
    WEEKS: A.weeks(snaps),
    get SESSIONS() { return live.sessions; },
    projectNotes: DATA.projectNotes && typeof DATA.projectNotes === 'object' ? DATA.projectNotes : {},
    weeklyRecap: DATA.weeklyRecap || null, builtAt: DATA.built_at || null,
    get FRESH() { const s = at(0); return A.freshness(s.at, s.enrichAge); },   // how old the live scan + its estimates are (top-bar badge)
    confirmedHashes: (DATA.telemetry && DATA.telemetry.confirmed_hashes) || {},
  };

  const listeners = new Set();
  const emit = () => listeners.forEach((f) => { try { f(); } catch (e) { console.error(e); } });
  const offs = [];
  const sub = (fn) => { try { const off = fn(); if (typeof off === 'function') offs.push(off); } catch (e) { console.error('[store] subscribe failed', e); } };
  // `p` may be a promise or a thunk (a thunk that throws synchronously becomes a rejected read)
  // Failed reads stay a warn (the screen must boot without that data), but they are counted:
  // a crash inside an adapter mapping on real boot data would otherwise no-op the whole read
  // with only a warn line, invisible to the selftest gate (it counts console.error only).
  const readFailures = { count: 0, samples: [] };
  const pull = (p, fn) => {
    if (typeof p === 'function') { try { p = p(); } catch (e) { p = Promise.reject(e); } }
    return Promise.resolve(p).then(fn).catch((e) => {
      readFailures.count++;
      if (readFailures.samples.length < 10) readFailures.samples.push(String((e && e.stack) || (e && e.message) || e).slice(0, 300));
      console.warn('[store] read failed', e);
    }).finally(emit);
  };

  // Claude Hub H3 — in-app chat turns. Events can beat the send() answer, so unknown turnIds wait in `pending`.
  const pendingChat = [];
  let chatTimer = null;
  // one coalesced emit per 50ms for streaming output (chat deltas, cast/session chunks);
  // state is applied at once, only the render is deferred — stream ends still emit() directly
  const emitSoon = () => { if (chatTimer) return; chatTimer = setTimeout(() => { chatTimer = null; emit(); }, 50); };
  // live.sessionOut keys ordered by last write, oldest first (eviction, onSessionOutput)
  const SESSION_OUT_CAP = 50;
  const sessionOutOrder = new Set();
  const applyChat = (e) => {
    if (!e || typeof e !== 'object' || typeof e.turnId !== 'string') return false;
    const turns = live.claudeChat.turns, i = turns.findIndex((t) => t.turnId === e.turnId);
    if (i < 0) { pendingChat.push(e); if (pendingChat.length > 200) pendingChat.shift(); return false; }
    turns[i] = A.chatReduce(turns[i], e, Date.now());
    return true;
  };
  async function sendClaudeChat(req = {}) {
    if (!hq || !hq.claudeChat) return { error: 'This window has no app bridge' };
    let r;
    try { r = await hq.claudeChat.send(req); } catch (e) { return { error: String((e && e.message) || e) }; }
    if (!r || typeof r !== 'object' || r.error || typeof r.turnId !== 'string') return { error: (r && r.error) || 'no answer from the app' };
    adoptClaudeTurn({ turnId: r.turnId, convId: req.conversationId || null, projectId: req.projectId || null, prompt: req.text, mode: req.mode, sessionId: r.sessionId || null, seeded: r.seeded || null });
    return r;
  }
  async function cancelClaudeChat(turnId) {
    if (!hq || !hq.claudeChat) return false;
    try { return (await hq.claudeChat.cancel(turnId)) === true; } catch { return false; }
  }

  function adoptClaudeTurn({ turnId, convId = null, projectId = null, prompt = '', mode = 'read-only', sessionId = null, seeded = null } = {}) {
    if (typeof turnId !== 'string' || !turnId) return false;
    const turns = live.claudeChat.turns;
    if (turns.some((t) => t.turnId === turnId)) return false;
    turns.push(A.chatTurnNew({ turnId, convId, projectId, prompt, mode, sessionId, seeded, now: Date.now() }));
    if (turns.length > 20) turns.splice(0, turns.length - 20);
    for (const e of pendingChat.splice(0).filter((x) => { if (x.turnId === turnId) return true; pendingChat.push(x); return false; })) applyChat(e);
    emit();
    return true;
  }
  // one cast row; name/icon from the event, else the catalog, else the spell id
  function castRow(d, t0) {
    const s = spellRow.get(d.spellId) || {};
    return { castId: d.castId, spellId: d.spellId, name: d.name || s.name || d.spellId, icon: d.icon || s.icon || '▶', chainId: d.chainId || null, chain: !!d.chain, out: [], status: 'running', t0: t0 || Date.now() };
  }
  // Settled casts stay for the Runs overlay until the next window reload, but not without
  // bound: over CAST_CAP settled top-level rows, the oldest (by t0) go. A chain parent goes
  // together with its chainId member rows — the Runs overlay resolves members through the
  // parent, so dropping the parent alone would float them to the top level — and a row still
  // running, or a parent with a running member, is never evicted.
  const CAST_CAP = 150;
  function evictSettledCasts() {
    const rows = Object.values(live.casts);
    const members = new Map();
    for (const c of rows) if (c.chainId) { const l = members.get(c.chainId); l ? l.push(c) : members.set(c.chainId, [c]); }
    const settled = rows.filter((c) => !c.chainId && c.done && !(members.get(c.castId) || []).some((m) => !m.done));
    const extra = settled.length - CAST_CAP;
    if (extra <= 0) return;
    for (const c of settled.sort((a, b) => (a.t0 || 0) - (b.t0 || 0)).slice(0, extra)) {
      delete live.casts[c.castId];
      for (const m of members.get(c.castId) || []) delete live.casts[m.castId];
    }
  }

  // money space (spec: space-port-money). Main owns the data; every answer carries a fresh view.
  // A refused write must not blank a view already on screen — only a failed FIRST read shows the error state.
  function takeMoney(r) {
    if (r && typeof r.error === 'string') { if (!live.money.view) live.money = { view: null, error: r.error, loaded: true }; return r; }
    if (r && r.view) live.money = { view: r.view, error: '', loaded: true };
    return r;
  }
  function refreshMoney() {
    if (!hq || !hq.money || !hq.money.read) return Promise.resolve();
    return pull(() => hq.money.read(), (r) => { takeMoney(r); });
  }
  // writes: resolve main's answer as-is (logic/money.js toasts r.error / r.note); never reject
  function applyMoney(intent) {
    if (!hq || !hq.money || !hq.money.apply) return Promise.resolve({ error: 'money needs the desktop bridge' });
    return Promise.resolve().then(() => hq.money.apply(intent)).then(takeMoney, (e) => ({ error: (e && e.message) || String(e) })).finally(emit);
  }
  // a dry log-line (the quick line's preview chip): main answers {preview} and writes nothing, so it never touches live.money or emits
  function previewMoneyLine(text) {
    if (!hq || !hq.money || !hq.money.apply) return Promise.resolve({ error: 'money needs the desktop bridge' });
    return Promise.resolve().then(() => hq.money.apply({ type: 'log-line', text, from: 'today', dry: true })).catch((e) => ({ error: (e && e.message) || String(e) }));
  }
  function importMoney() {
    if (!hq || !hq.money || !hq.money.importFile) return Promise.resolve({ error: 'money needs the desktop bridge' });
    return Promise.resolve().then(() => hq.money.importFile()).then(takeMoney, (e) => ({ error: (e && e.message) || String(e) })).finally(emit);
  }
  // Operator Brief (spec 2026-11-05-operator-design): main ranks, the store only holds the last answer
  function takeBrief(r) {
    if (r && r.brief) live.brief = { brief: r.brief, error: '', loaded: true };
    else if (r && typeof r.error === 'string' && !live.brief.brief) live.brief = { brief: null, error: r.error, loaded: true };
    return r;
  }
  function refreshBrief() {
    if (!hq || !hq.brief || !hq.brief.read) return Promise.resolve();
    return pull(() => hq.brief.read(), (r) => { takeBrief(r); });
  }
  // a dismiss resolves main's answer (the brief without that item); a failure rejects, so logic/brief.js can say so
  function dismissBrief(key) {
    if (!hq || !hq.brief || !hq.brief.dismiss) return Promise.resolve({ error: 'the Brief needs the desktop bridge' });
    return Promise.resolve().then(() => hq.brief.dismiss(key)).then(takeBrief).finally(emit);
  }
  // Sessions board (dashboard/sessions-board.js): main classifies, the store only holds the last answer. A failed read keeps the cards
  // already shown; a refused resume never touches them (main's reason goes back to the caller untouched).
  function refreshBoard() {
    if (!hq || !hq.sessionsBoard || !hq.sessionsBoard.read) return Promise.resolve();
    return pull(() => hq.sessionsBoard.read(), (r) => {
      if (r && r.board) live.board = { board: r.board, error: '', loaded: true };
      else live.board = { board: live.board.board, error: (r && typeof r.error === 'string' && r.error) || 'The sessions board could not be read', loaded: true };
    });
  }
  function resumeSession(id, opts) {
    if (!hq || !hq.sessionsBoard || !hq.sessionsBoard.resume) return Promise.resolve({ error: 'The sessions board needs the desktop app' });
    return Promise.resolve().then(() => hq.sessionsBoard.resume(id, opts || {}));
  }
  // Client delivery (dashboard/delivery.js): main builds each project's card, the store holds the last answer per project. A failed read or a
  // refused write never blanks a card already shown (the error is kept on the slice and only a first load shows it).
  function refreshDelivery(id) {
    if (!hq || !hq.delivery || !hq.delivery.read || !id) return Promise.resolve();
    return pull(() => hq.delivery.read(id), (r) => {
      if (r && typeof r === 'object' && !r.error) live.delivery = { byProject: Object.assign({}, live.delivery.byProject, { [id]: r }), error: '', loaded: true };
      else live.delivery = { byProject: live.delivery.byProject, error: (r && typeof r.error === 'string' && r.error) || 'The client delivery card could not be read', loaded: true };
    });
  }
  function applyDelivery(intent) {
    if (!hq || !hq.delivery || !hq.delivery.apply) return Promise.resolve({ error: 'client delivery needs the desktop app' });
    return Promise.resolve().then(() => hq.delivery.apply(intent)).then((r) => {
      if (r && typeof r === 'object' && !r.error && intent && intent.projectId) live.delivery = { byProject: Object.assign({}, live.delivery.byProject, { [intent.projectId]: r }), error: '', loaded: true };
      return r;
    }, (e) => ({ error: (e && e.message) || String(e) })).finally(emit);
  }
  function refreshLlm(force) {
    if (!hq || !hq.probeLlm) return Promise.resolve();
    return pull(() => hq.probeLlm({ force: !!force }), (r) => { live.llm = r || null; });
  }
  // a fresh pc-health sidecar (e.g. after a machine fix); null falls back to the baked one
  function refreshMachine(pcHealth) {
    live.pcHealth = isObj(pcHealth) ? pcHealth : null;
    emit();
  }
  // a fresh GitHub snapshot (Projects › GitHub Refresh); junk or {error} keeps the baked one
  function refreshGithub(g) {
    if (!isObj(g) || typeof g.state !== 'string') return false;
    live.github = g;
    emit();
    return true;
  }
  // a fresh Vercel + Supabase snapshot (Projects › Accounts Refresh); junk or {error} keeps the baked one
  function refreshAccounts(a) {
    if (!isObj(a) || !isObj(a.vercel) || !isObj(a.supabase)) return false;
    live.accounts = a;
    emit();
    return true;
  }

  // hq:live-state → what was running before this window (re)loaded
  let scanPushed = false, prefsPushed = false;
  function hydrate(s) {
    if (!isObj(s)) return;
    const dev = {};
    for (const d of arr(s.dev)) if (d && d.id) dev[d.id] = { since: msOf(d.since) || null };   // unknown start (pre-M2 main) stays unknown — the row says 'running', not a made-up time
    live.dev = { ...dev, ...live.dev };                                                          // a dev-status push already received is newer
    for (const c of arr(s.casts)) if (c && c.castId && !live.casts[c.castId]) live.casts[c.castId] = castRow(c, msOf(c.startedAt));   // output already streaming in wins
    if (!scanPushed && isObj(s.scan)) live.scan = s.scan;
  }

  // resolves once every initial read has settled (app.js ignores it; tests and selftests await it)
  function start() {
    if (!hq) return Promise.resolve();
    const reads = [];
    scanPushed = prefsPushed = false;
    if (hq.getSessions) reads.push(pull(() => hq.getSessions(), (s) => { live.sessions = A.sessions(s, PROJS); }));
    if (hq.onClaudeSessions) sub(() => hq.onClaudeSessions((s) => { live.sessions = A.sessions(s, PROJS); emit(); }));
    if (hq.onSessionOutput) sub(() => hq.onSessionOutput((d) => {
      if (!d || !d.jobId) return;
      live.sessionOut[d.jobId] = ((live.sessionOut[d.jobId] || '') + String(d.chunk || '')).slice(-20000);
      // newest SESSION_OUT_CAP buffers by last write: a window left open across many sessions
      // must not hold every finished session's 20k tail forever (evicted ones fall back to the
      // session row's own tail in vals/claude.js). Recency gets its own ledger — object key
      // order can't be trusted for numeric-looking ids.
      sessionOutOrder.delete(d.jobId); sessionOutOrder.add(d.jobId);
      if (sessionOutOrder.size > SESSION_OUT_CAP) {
        const oldest = sessionOutOrder.keys().next().value;
        sessionOutOrder.delete(oldest); delete live.sessionOut[oldest];
      }
      emitSoon();   // chunks arrive one IPC task each; a full render per chunk is jank (same coalescer as chat deltas)
    }));
    if (hq.onDevStatus) sub(() => hq.onDevStatus((d) => { if (d && d.id) { live.dev = { ...live.dev, [d.id]: d.running ? { since: msOf(d.since) || Date.now() } : null }; emit(); } }));
    // the periodic machine push re-renders only while the window is visible (live/visibility-gate.mjs); history is read by main, never from this push
    if (hq.onMachine) sub(() => { const gate = createVisibilityGate({ emit }); const off = hq.onMachine((m) => { live.machine = m || null; gate.tick(); }); return () => { try { if (typeof off === 'function') off(); } finally { gate.dispose(); } }; });
    if (hq.getBrowserLive) reads.push(pull(() => hq.getBrowserLive(), (b) => { live.browserNow = b || null; }));
    if (hq.onBrowserTab) sub(() => hq.onBrowserTab((b) => { live.browserNow = b || null; emit(); }));
    if (hq.onCastOutput) sub(() => hq.onCastOutput((d) => {
      if (!d || !d.castId) return;
      const c = live.casts[d.castId] || (live.casts[d.castId] = castRow(d));
      String(d.chunk || '').split(/\r?\n/).filter(Boolean).forEach((l) => c.out.push((d.stream === 'err' ? '✗ ' : '') + l));
      if (c.out.length > 400) c.out = c.out.slice(-400);
      emitSoon();   // chunks arrive one IPC task each; a full render per chunk is jank (same coalescer as chat deltas)
    }));
    if (hq.onCastDone) sub(() => hq.onCastDone((d) => {
      if (!d || !d.castId) return;
      const c = live.casts[d.castId] || (live.casts[d.castId] = castRow(d));
      c.status = d.outcome === 'resolved' ? 'ok' : 'failed';
      // a chain settles with exit_code null (its member's cast has the code); null or missing reads "exit code unknown"
      c.meta = Math.round((d.duration_ms || 0) / 1000) + 's' + (d.outcome === 'resolved' ? '' : d.timed_out ? ' · timed out' : ' · ' + A.exitLabel(d.exit_code));
      c.done = true;
      evictSettledCasts();
      emit();   // a settle flips a visible status (and flushes any coalesced output) at once
    }));
    // subscribe before asking, so nothing that happens in between is lost
    if (hq.onScanStatus) sub(() => hq.onScanStatus((s) => { if (isObj(s)) { scanPushed = true; live.scan = s; emit(); } }));
    if (hq.liveState) reads.push(pull(() => hq.liveState(), hydrate));
    if (hq.uiPrefs && hq.uiPrefs.on) sub(() => hq.uiPrefs.on((p) => { if (isObj(p)) { prefsPushed = true; live.uiPrefs = p; emit(); } }));
    if (hq.uiPrefs && hq.uiPrefs.get) reads.push(pull(() => hq.uiPrefs.get(), (p) => { if (isObj(p) && !prefsPushed) live.uiPrefs = p; }));
    if (hq.claudeChat && hq.claudeChat.on) sub(() => hq.claudeChat.on((e) => { if (applyChat(e)) { if (e.kind === 'delta' || e.kind === 'tool') emitSoon(); else emit(); } }));
    if (hq.claudeHub && hq.claudeHub.health) reads.push(pull(() => hq.claudeHub.health(), (h) => { live.claudeHub = isObj(h) ? h : null; }));
    if (hq.claudeHub && hq.claudeHub.on) sub(() => hq.claudeHub.on((e) => {
      if (!isObj(e)) return;
      if (e.event === 'progress' && isObj(e.data)) {
        live.claudeHub = { ...(live.claudeHub || {}), state: e.data.done >= e.data.total ? 'ready' : 'indexing', backfill: e.data };
        if (e.data.done >= e.data.total) pull(() => hq.claudeHub.health(), (h) => { live.claudeHub = isObj(h) ? h : live.claudeHub; });
      } else if (e.event === 'health' && isObj(e.data)) live.claudeHub = e.data;
      // a Hub that came up after the first health() answered "starting" (a reader never backfills, so no progress follows)
      else if (e.event === 'ready' && hq.claudeHub.health) pull(() => hq.claudeHub.health(), (h) => { live.claudeHub = isObj(h) ? h : live.claudeHub; retryLibLoad(); });
      // the Hub indexed something new (a live append, a sweep): the card's counts are from the last answer, so ask again
      else if (e.event === 'changed') {
        if (hq.claudeHub.health) pull(() => hq.claudeHub.health(), (h) => { live.claudeHub = isObj(h) ? h : live.claudeHub; });
        if (lib().convs) syncClaudeLib();
        if (lib().stats) refreshClaudeStats();
        for (const k of new Set([...Object.keys(lib().byHq), ...Object.keys(lib().pageErr)])) refreshClaudeForProject(k);
        const docIds = Array.isArray(e.data && e.data.documents) ? e.data.documents : [];
        if (docIds.length && lib().q && /[\p{L}\p{N}]/u.test(lib().q)) searchClaude(lib().q);
        if (docIds.length && lib().doc && lib().doc.id && docIds.includes(lib().doc.id)) openClaudeDocument(lib().doc.id);
        const t = lib().thread;
        if (t && t.conversation && Array.isArray(e.data && e.data.ids) && e.data.ids.includes(t.conversation.id)) syncClaudeThread(t.conversation.id);
      }
      retryLibLoad();
      emit();
    }));
    reads.push(refreshLlm(false));
    if (hq.money) reads.push(refreshMoney());
    if (hq.sessionsBoard) {
      reads.push(refreshBoard());
      if (hq.sessionsBoard.onBoard) sub(() => hq.sessionsBoard.onBoard((b) => { if (b && Array.isArray(b.sessions)) { live.board = { board: b, error: '', loaded: true }; emit(); } }));
    }
    if (hq.brief) {
      reads.push(refreshBrief());
      if (hq.brief.onBrief) sub(() => hq.brief.onBrief((b) => { if (b && Array.isArray(b.items)) { live.brief = { brief: b, error: '', loaded: true }; emit(); } }));
    }
    cosmosSlice.watchCosmos();
    return Promise.all(reads).then(() => {});
  }
  const lib = () => live.claudeLib;
  // the first library load can land while the Hub is still starting ('hub not running'): once it reports ready/indexing, ask again
  function retryLibLoad() {
    const h = live.claudeHub;
    if (!h || !(h.state === 'ready' || h.state === 'indexing')) return;
    if (lib().convs === null && lib().error && !lib().busy) refreshClaudeLib();
    // a project page or History that failed its first load while the Hub was starting asks again now
    for (const k of Object.keys(lib().pageErr)) if (lib().pageErr[k] && lib().byHq[k] === undefined) refreshClaudeForProject(k);
    if (lib().statsErr && !lib().stats) refreshClaudeStats();
  }
  // One error slot for the whole library: each ENTRY function clears it before it asks (fresh action, fresh verdict);
  // a success never clears it, so two parallel calls cannot erase each other's failure. busy counts calls in flight.
  let libPending = 0;
  // stale() answers "is this response still wanted?": a late answer for a closed thread, a replaced search or changed filters is dropped whole
  // fail(msg) routes a failure to a slot of its own (project page, History stats) instead of the shared Chats banner
  const hubCall = (fn, ok, stale, fail) => {
    if (!hq || !hq.claudeHub) return Promise.resolve();
    libPending++; lib().busy = true;
    return Promise.resolve().then(fn).then((r) => {
      if (stale && stale()) return;
      if (r && typeof r === 'object' && !Array.isArray(r) && r.error) { (fail || setLibError)('Claude Hub: ' + r.error); return; }
      ok(r);
    }).catch((e) => { if (!(stale && stale())) (fail || setLibError)('Claude Hub: ' + ((e && e.message) || e)); })
      .finally(() => { libPending--; lib().busy = libPending > 0; emit(); });
  };
  const setLibError = (m) => { lib().error = m; };
  const fresh = () => { lib().error = null; };
  const PAGE = 50, MAXPAGE = 200;
  // per-slot sequence numbers: a request is current only while its slot's number is unchanged
  const seq = { filters: 0, thread: 0, search: 0, doc: 0 };
  const convBefore = (a, b) => a.last_at < b.last_at || (a.last_at === b.last_at && a.id < b.id); // a sorts after b in (last_at DESC, id DESC)
  function refreshClaudeLib(filters = lib().filters) {
    lib().filters = { ...filters }; fresh();
    const my = ++seq.filters, stale = () => my !== seq.filters;
    return Promise.all([
      hubCall(() => hq.claudeHub.projects({}), (r) => { lib().projects = Array.isArray(r) ? r : []; }, stale),
      hubCall(() => hq.claudeHub.conversations({ ...lib().filters, limit: PAGE }), (r) => { const rows = Array.isArray(r) ? r : []; lib().convs = rows; lib().convsMore = rows.length === PAGE; }, stale),
    ]);
  }
  // A Hub `changed` event: refetch the head (as many rows as are loaded, up to the Hub's cap) and merge by id, keeping every older page already loaded.
  function syncClaudeLib() {
    const have = lib().convs || [], n = Math.max(PAGE, Math.min(MAXPAGE, have.length));
    const my = seq.filters, stale = () => my !== seq.filters;
    fresh();
    return Promise.all([
      hubCall(() => hq.claudeHub.projects({}), (r) => { lib().projects = Array.isArray(r) ? r : []; }, stale),
      hubCall(() => hq.claudeHub.conversations({ ...lib().filters, limit: n }), (r) => {
        const rows = Array.isArray(r) ? r : [], cur = lib().convs || [], ids = new Set(rows.map((x) => x.id)), edge = rows[rows.length - 1];
        const tail = edge ? cur.filter((x) => !ids.has(x.id) && convBefore(x, edge)) : [];
        lib().convs = rows.concat(tail);
        lib().convsMore = tail.length ? lib().convsMore : rows.length >= n;
      }, stale),
    ]);
  }
  function moreClaudeConvs() {
    const rows = lib().convs || [], last = rows[rows.length - 1];
    if (!last) return Promise.resolve();
    fresh();
    const my = seq.filters, stale = () => my !== seq.filters;
    return hubCall(() => hq.claudeHub.conversations({ ...lib().filters, limit: PAGE, before: last.last_at, beforeId: last.id }),
      (r) => { const more = Array.isArray(r) ? r : [], cur = lib().convs || [], ids = new Set(cur.map((x) => x.id)); lib().convs = cur.concat(more.filter((x) => !ids.has(x.id))); lib().convsMore = more.length === PAGE; }, stale);
  }
  function searchClaude(q) {
    lib().q = String(q || '');
    const my = ++seq.search, stale = () => my !== seq.search;
    if (!/[\p{L}\p{N}]/u.test(lib().q)) { fresh(); lib().hits = null; lib().docHits = null; lib().noTerms = lib().q.trim() !== ''; emit(); return Promise.resolve(); }
    if (!hq || !hq.claudeHub) return Promise.resolve();   // the dev harness / an older preload has no Hub: the search box still renders, so Enter must be a no-op, not a TypeError (hubCall's guard only covers calls made through it)
    lib().noTerms = false; fresh();
    const docs = hq.claudeHub.documents
      ? hubCall(() => hq.claudeHub.documents({ q: lib().q, limit: 20 }), (r) => { lib().docHits = Array.isArray(r) ? r : []; }, stale)
      : Promise.resolve();
    return Promise.all([hubCall(() => hq.claudeHub.search(lib().q, { limit: 50 }), (r) => { lib().hits = Array.isArray(r) ? r : []; }, stale), docs]);
  }
  const DOC_GONE = 'That document is no longer in the index (its file was removed or it was forgotten).';
  function openClaudeDocument(id) {
    if (!hq || !hq.claudeHub || !hq.claudeHub.document) return Promise.resolve();
    const my = ++seq.doc, stale = () => my !== seq.doc;
    lib().doc = { id: String(id), loading: true }; emit();
    return hubCall(() => hq.claudeHub.document(String(id)), (r) => { lib().doc = r && r.id ? r : { id: String(id), error: DOC_GONE }; }, stale,
      (m) => { lib().doc = { id: String(id), error: m }; });
  }
  function closeClaudeDocument() { ++seq.doc; lib().doc = null; emit(); }
  function openClaudeThread(id) {
    fresh();
    const my = ++seq.thread;
    return hubCall(() => hq.claudeHub.conversation(id, { limit: 200 }), (r) => { lib().thread = r && r.conversation ? r : { missing: id }; }, () => my !== seq.thread);
  }
  // A Hub `changed` event for the open thread: fetch the newest page and merge it onto what is loaded, keeping any earlier pages.
  function syncClaudeThread(id) {
    const t0 = lib().thread;
    if (!t0 || !t0.conversation || t0.conversation.id !== id) return Promise.resolve();
    fresh();
    const my = seq.thread;
    return hubCall(() => hq.claudeHub.conversation(id, { limit: 200 }), (r) => {
      const cur = lib().thread;
      if (!cur || !cur.conversation || cur.conversation.id !== id) return;
      if (!r || !r.conversation) { lib().thread = { missing: id }; return; }
      const fm = r.messages || [], idx = fm.length ? cur.messages.findIndex((m) => m.id === fm[0].id) : -1;
      // overlap found: keep the loaded older pages and their hasMore; no overlap (more than a page arrived): the fetched page stands alone
      lib().thread = idx >= 0 ? { ...r, messages: cur.messages.slice(0, idx).concat(fm), hasMore: cur.hasMore } : r;
    }, () => my !== seq.thread);
  }
  function earlierClaudeThread() {
    const t = lib().thread, first = t && t.messages && t.messages[0];
    if (!first || !t.hasMore) return Promise.resolve();
    fresh();
    const my = seq.thread, id = t.conversation.id;
    return hubCall(() => hq.claudeHub.conversation(id, { limit: 200, before: first.at, beforeId: first.id }),
      (r) => {
        const cur = lib().thread;
        if (!r || !r.conversation || !cur || !cur.conversation || cur.conversation.id !== id) return;
        const ids = new Set(cur.messages.map((m) => m.id));
        lib().thread = { ...cur, messages: r.messages.filter((m) => !ids.has(m.id)).concat(cur.messages), hasMore: !!r.hasMore };
      }, () => my !== seq.thread);
  }
  function refreshClaudeForProject(hqProjectId) {
    if (!hqProjectId) return Promise.resolve();
    // its own error slot (a background page fetch must not put a banner on Chats); cleared here as this entry's fresh action
    lib().pageErr = { ...lib().pageErr, [hqProjectId]: null };
    return hubCall(() => hq.claudeHub.conversations({ hqProjectId, limit: 5 }),
      (r) => { lib().byHq = { ...lib().byHq, [hqProjectId]: Array.isArray(r) ? r : [] }; },
      null, (m) => { lib().pageErr = { ...lib().pageErr, [hqProjectId]: m }; });
  }
  function closeClaudeThread() { seq.thread++; lib().thread = null; emit(); }
  const localDay = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const askHq = (f) => Promise.resolve().then(f).catch((e) => ({ error: String((e && e.message) || e).slice(0, 300) }));
  function refreshClaudeStats(days = 30) {
    const to = new Date(), from = new Date(to.getTime() - (days - 1) * 86400000);
    lib().statsErr = null;
    return hubCall(() => hq.claudeHub.stats({ from: localDay(from), to: localDay(to), tzOffsetMin: -new Date().getTimezoneOffset() }), (r) => { lib().stats = r; }, null, (m) => { lib().statsErr = m; });
  }
  const cosmosSlice = createCosmosSlice({ hq, live, emit, pull });
  const securitySlice = createSecuritySlice({ hq, live, emit, pull });   // nothing in boot, nothing to stop
  const todaySlice = createTodaySlice({ hq, live, emit, pull });   // refreshToday(dayOffset); no subscription, nothing to stop
  function stop() { offs.splice(0).forEach((f) => { try { f(); } catch {} }); clearTimeout(chatTimer); chatTimer = null; cosmosSlice.stopCosmos(); }

  return {
    model, live, bridge: !!hq, hq, readFailures,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit, start, stop, refreshLlm, refreshMoney, applyMoney, previewMoneyLine, importMoney, refreshBrief, dismissBrief, refreshBoard, resumeSession, refreshDelivery, applyDelivery, refreshMachine, refreshGithub, refreshAccounts,
    refreshClaudeLib, syncClaudeLib, moreClaudeConvs, searchClaude, openClaudeDocument, closeClaudeDocument, openClaudeThread, earlierClaudeThread, closeClaudeThread, refreshClaudeStats, refreshClaudeForProject,
    sendClaudeChat, cancelClaudeChat, adoptClaudeTurn, ...cosmosSlice, ...todaySlice, ...securitySlice,
  };
}
