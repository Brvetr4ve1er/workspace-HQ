// Live wire, the rules (CONTRACT "Live wire"). Invented sessions only.
//   node --test dashboard/live-wire-core.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('./live-wire-core.js');

const T = Date.parse('2026-12-24T10:00:00Z');
const MIN = 60e3, HOUR = 3600e3;
const IH = 'a'.repeat(16), IH2 = 'b'.repeat(16);
const ASK = '1'.repeat(12), ASK2 = '2'.repeat(12);
const S = 'sess-1';
// run([event, atMs, fields], …) from an empty state
const step = (st, [event, at, f = {}]) => core.reduce(st, { event, session: S, ...f }, T + at);
const run = (...evs) => evs.reduce(step, core.emptyState('salt'));
const one = (st, at = 0) => core.crew(st, { now: T + at })[0];
const doing = (st, at = 0) => one(st, at)?.doing;

test('doing: every event and tool', () => {
  assert.equal(doing(run(['SessionStart', 0])), 'done');
  assert.equal(doing(run(['UserPromptSubmit', 0])), 'thinking');
  assert.equal(doing(run(['Stop', 0])), 'done');
  assert.equal(doing(run(['PostToolUse', 0, { tool: 'Read', ih: IH }])), 'thinking');
  assert.equal(doing(run(['PostToolUseFailure', 0, { tool: 'Bash' }])), 'thinking');
  const by = {
    reading: ['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'NotebookRead'], typing: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'],
    question: ['AskUserQuestion', 'ExitPlanMode'], running: ['Bash', 'PowerShell', 'Task', 'mcp__x__y', 'constructor', 'SomethingNew'],
  };
  for (const [want, tools] of Object.entries(by)) for (const tool of tools) assert.equal(doing(run(['PreToolUse', 0, { tool }])), want, tool);
  assert.equal(doing(run(['PreToolUse', 0, { tool: 'Bash', hint: 'test' }])), 'testing');
  assert.equal(doing(run(['PreToolUse', 0, { tool: 'Bash', hint: 'nope' }])), 'running');
  assert.equal(run(['UserPromptSubmit', 0], ['SessionEnd', 1]).sessions.size, 0);
});

test('since moves only when doing changes; lastAt at every event', () => {
  const st = run(['PreToolUse', 0, { tool: 'Read', ih: IH }], ['PreToolUse', 2000, { tool: 'Grep', ih: IH2 }]);
  assert.equal(one(st, 2000).since, new Date(T).toISOString());
  assert.equal(one(st, 2000).lastAt, new Date(T + 2000).toISOString());
  assert.equal(one(step(st, ['PreToolUse', 3000, { tool: 'Bash' }]), 3000).since, new Date(T + 3000).toISOString());
});

test('compacting in the middle of work is not the owner\'s turn', () => {
  assert.equal(doing(run(['UserPromptSubmit', 0], ['SessionStart', 10, { source: 'compact' }])), 'thinking');
  assert.equal(doing(run(['UserPromptSubmit', 0], ['SessionStart', 10, { source: 'resume' }])), 'done');
});

test('a permission prompt: waiting, then allow, deny, gone and expired', () => {
  const asked = run(['PreToolUse', 0, { tool: 'Bash', hint: 'test', ih: IH }], ['PermissionRequest', 100, { tool: 'Bash', hint: 'test', ih: IH, ask: ASK }]);
  const row = one(asked, 100);
  assert.equal(row.doing, 'waiting');
  assert.deepEqual(row.ask, { ref: ASK, tool: 'Bash', since: new Date(T + 100).toISOString() });
  assert.equal(core.live(asked, T + 100)[0].asking, true);
  for (const [how, want] of [['allow', 'testing'], ['deny', 'thinking'], ['gone', 'done']]) {
    const st = core.closeAsk(asked, ASK, T + 200, how);
    assert.equal(doing(st, 200), want, how);
    assert.equal('ask' in one(st, 200), false);
  }
  // nine minutes passed: the terminal still asks, the app just cannot answer it any more
  const old = core.closeAsk(asked, ASK, T + 9 * MIN, 'expired');
  assert.equal(doing(old, 9 * MIN), 'waiting');
  assert.equal('ask' in one(old, 9 * MIN), false);
  assert.equal(core.findAsk(old, ASK).held, false);
  assert.equal(doing(old, 2 * HOUR), 'waiting');
  assert.equal(doing(step(old, ['PostToolUse', 10 * MIN, { tool: 'Bash', ih: IH }]), 10 * MIN), 'thinking');
  assert.equal(core.closeAsk(asked, ASK2, T, 'allow'), asked);
});

test('overtaken by the finished tool with the same ih, a main Stop, a new prompt or the end; by nothing else', () => {
  const asked = run(['PermissionRequest', 0, { tool: 'Bash', ih: IH, ask: ASK }]);
  const open = (st) => core.findAsk(st, ASK) !== null;
  for (const e of ['PostToolUse', 'PostToolUseFailure']) {
    assert.equal(open(step(asked, [e, 10, { tool: 'Bash', ih: IH }])), false);
    assert.equal(open(step(asked, [e, 10, { tool: 'Bash', ih: IH, agent: 'a1' }])), false);
    assert.equal(open(step(asked, [e, 10, { tool: 'Bash', ih: IH2 }])), true);
    assert.equal(open(step(asked, [e, 10, { tool: 'Bash' }])), true);
  }
  for (const e of ['Stop', 'UserPromptSubmit', 'SessionEnd']) {
    assert.equal(open(step(asked, [e, 10])), false, e);
    assert.equal(open(step(asked, [e, 10, { agent: 'a1' }])), true, e);
    assert.equal(open(core.reduce(asked, { event: e, session: 'other' }, T)), true);
  }
  assert.equal(open(step(asked, ['PreToolUse', 10, { tool: 'Read', ih: IH }])), true);
  assert.equal(doing(step(asked, ['PreToolUse', 10, { tool: 'Read' }]), 10), 'waiting');
  // an ask with no ih is not matched by a finished tool with no ih
  assert.equal(open(step(run(['PermissionRequest', 0, { tool: 'Bash', ask: ASK }]), ['PostToolUse', 1, { tool: 'Bash' }])), true);
});

test('parallel asks: the oldest is shown, then the next', () => {
  let st = run(['PermissionRequest', 0, { tool: 'Bash', ih: IH, ask: ASK }], ['PermissionRequest', 5, { tool: 'Write', ih: IH2, ask: ASK2 }]);
  assert.equal(one(st, 5).ask.ref, ASK);
  st = core.closeAsk(st, ASK, T + 10, 'allow');
  assert.equal(one(st, 10).ask.ref, ASK2);
  assert.equal(doing(st, 10), 'waiting');
  assert.equal(doing(core.closeAsk(st, ASK2, T + 20, 'allow'), 20), 'typing');
});

test('AskUserQuestion and ExitPlanMode are questions for the terminal: nothing to answer here', () => {
  for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
    const st = run(['PermissionRequest', 0, { tool, ih: IH, ask: ASK }]);
    assert.equal(doing(st), 'question');
    assert.equal(core.findAsk(st, ASK), null);
    assert.equal('ask' in one(st), false);
  }
  const helper = run(['PermissionRequest', 0, { tool: 'ExitPlanMode', ih: IH, ask: ASK, agent: 'a1' }]);
  assert.equal(doing(helper), 'waiting');
  assert.equal('ask' in one(helper), false);
});

test('helpers: counted for two minutes, never change the main line, except by asking', () => {
  let st = run(['PreToolUse', 0, { tool: 'Task' }], ['PreToolUse', 10, { tool: 'Read', agent: 'a1' }], ['PostToolUse', 20, { tool: 'Read', agent: 'a2' }], ['Stop', 30, { agent: 'a2' }]);
  assert.equal(doing(st, 30), 'running');
  assert.equal(one(st, 30).helpers, 2);
  assert.equal(one(st, 2 * MIN + 10).helpers, 1);
  assert.equal(one(st, 3 * MIN).helpers, 0);
  st = step(st, ['PermissionRequest', 40, { tool: 'Edit', agent: 'a1', ask: ASK }]);
  assert.equal(doing(st, 40), 'waiting');
  assert.equal(doing(core.closeAsk(st, ASK, T + 50, 'allow'), 50), 'running');
  assert.equal(doing(core.closeAsk(st, ASK, T + 50, 'deny'), 50), 'running');
  // a helper's event keeps a long run from going quiet
  st = step(run(['PreToolUse', 0, { tool: 'Task' }]), ['PreToolUse', 29 * MIN, { tool: 'Read', agent: 'a1' }]);
  assert.equal(doing(st, 40 * MIN), 'running');
});

test('out of order: a start after its own end does not stick, a real second run does', () => {
  const late = run(['UserPromptSubmit', 0], ['PostToolUse', 100, { tool: 'Bash', ih: IH }], ['PreToolUse', 200, { tool: 'Bash', ih: IH }]);
  assert.equal(doing(late, 200), 'thinking');
  assert.equal(doing(step(late, ['PreToolUse', 300, { tool: 'Bash', ih: IH }]), 300), 'running');
  const again = run(['PreToolUse', 0, { tool: 'Bash', ih: IH }], ['PostToolUse', 100, { tool: 'Bash', ih: IH }], ['PreToolUse', 200, { tool: 'Bash', ih: IH }]);
  assert.equal(doing(again, 200), 'running');
  assert.equal(doing(run(['PostToolUse', 0, { tool: 'Bash', ih: IH }], ['PreToolUse', 5000, { tool: 'Bash', ih: IH }]), 5000), 'running');
  assert.equal(doing(run(['PostToolUse', 0, { tool: 'Bash', ih: IH }], ['PreToolUse', 10, { tool: 'Bash', ih: IH2 }]), 10), 'running');
  // a late end after Stop
  assert.equal(doing(run(['PreToolUse', 0, { tool: 'Bash', ih: IH }], ['Stop', 100], ['PostToolUse', 150, { tool: 'Bash', ih: IH }]), 150), 'done');
  assert.equal(doing(run(['Stop', 0], ['UserPromptSubmit', 10], ['PostToolUse', 20, { tool: 'Bash', ih: IH }]), 20), 'thinking');
});

test('out of order: a late event does not bring a closed session back; resuming it does', () => {
  const ended = run(['UserPromptSubmit', 0], ['SessionEnd', 100]);
  for (const e of [['PostToolUse', 200, { tool: 'Bash' }], ['Stop', 200], ['SessionStart', 200, { source: 'startup' }], ['PermissionRequest', 200, { tool: 'Bash', ask: ASK }]]) {
    assert.equal(step(ended, e).sessions.size, 0, e[0]);
  }
  assert.equal(doing(step(ended, ['SessionStart', 200, { source: 'resume' }]), 200), 'done');
  assert.equal(doing(step(ended, ['UserPromptSubmit', 5100]), 5100), 'thinking');
});

test('time: quiet after 30 min, done and quiet dropped after 2 h, an unanswered prompt stops being claimed after 2 h', () => {
  const work = run(['PreToolUse', 0, { tool: 'Bash' }]);
  assert.equal(doing(work, 30 * MIN - 1), 'running');
  assert.equal(doing(work, 30 * MIN), 'quiet');
  assert.equal(one(work, 45 * MIN).since, new Date(T + 30 * MIN).toISOString());
  assert.equal(doing(work, 2.5 * HOUR - 1), 'quiet');
  assert.equal(one(work, 2.5 * HOUR), undefined);
  assert.equal(doing(step(core.prune(work, T + 40 * MIN), ['PreToolUse', 41 * MIN, { tool: 'Read', agent: 'a1' }]), 41 * MIN), 'running');
  const done = run(['Stop', 0]);
  assert.equal(doing(done, 2 * HOUR - 1), 'done');
  assert.equal(one(done, 2 * HOUR), undefined);
  const q = run(['PreToolUse', 0, { tool: 'AskUserQuestion' }]);
  assert.equal(doing(q, 2 * HOUR - 1), 'question');
  assert.equal(doing(q, 2 * HOUR), 'quiet');
  assert.equal(one(q, 4 * HOUR), undefined);
});

test('at most 200 kept (asks last to go) and 24 shown, those that need the owner first', () => {
  let st = core.reduce(core.emptyState(), { event: 'PermissionRequest', session: 'asker', tool: 'Bash', ask: ASK }, T);
  st = core.reduce(st, { event: 'PreToolUse', session: 'q', tool: 'AskUserQuestion' }, T + 5);
  for (let i = 0; i < 250; i++) st = core.reduce(st, { event: 'UserPromptSubmit', session: `s${i}` }, T + 10 + i);
  assert.equal(st.sessions.size, 200);
  assert.ok(st.sessions.has('asker') && st.sessions.has('s249') && !st.sessions.has('s0'));
  st = core.reduce(st, { event: 'PreToolUse', session: 'q', tool: 'AskUserQuestion' }, T + 300);
  const rows = core.crew(st, { now: T + 300 });
  assert.equal(rows.length, 24);
  assert.deepEqual(rows.slice(0, 3).map((r) => r.doing), ['question', 'waiting', 'thinking']);
  assert.ok(rows[2].lastAt > rows[3].lastAt);
});

test('junk is ignored, and the state handed in is never changed', () => {
  const st = run(['UserPromptSubmit', 0]);
  const before = JSON.stringify([...st.sessions.values()].map((s) => ({ ...s, asks: s.asks })));
  for (const bad of [null, 5, 'x', [], {}, { event: 'Stop' }, { event: 'Nope', session: S }, { event: 'constructor', session: S }, { event: 'Stop', session: 5 },
    { event: 'Stop', session: 'a b' }, { event: 'Stop', session: 'x'.repeat(200) }, { event: 'Stop', session: 'a\n' }, { event: 'PermissionRequest', session: S, tool: 'Bash' },
    { event: 'PermissionRequest', session: S, ask: ASK }, { event: 'PermissionRequest', session: S, tool: 'Bash', ask: 'zz' }]) assert.equal(core.reduce(st, bad, T), st);
  assert.equal(core.reduce(st, { event: 'Stop', session: S }, NaN), st);
  step(st, ['PermissionRequest', 1, { tool: 'Bash', ask: ASK, agent: 'a1' }]); step(st, ['Stop', 1]);
  assert.equal(JSON.stringify([...st.sessions.values()].map((s) => ({ ...s, asks: s.asks }))), before);
  const e = core.cleanEvent({ event: 'PreToolUse', session: S, tool: 'Ba\u202Esh', cwd: 'C:\\a\u0000b', agent: {}, ih: 'XYZ', hint: 1, extra: 'secret' });
  assert.deepEqual(JSON.parse(JSON.stringify(e)), { event: 'PreToolUse', session: S });
  assert.equal(core.crew(run(['PreToolUse', 0, { tool: '__proto__', session: '__proto__' }]), { now: T })[0].doing, 'running');
});

test('a page never sees the session id, a folder or a command; the tool name is cut at 40', () => {
  const st = run(['PermissionRequest', 0, { tool: 'mcp__' + 'x'.repeat(80), ask: ASK, cwd: 'C:\\secret\\place', input: { command: 'rm' }, project: { id: 'lamp', name: 'Lamp\u0007 Shop', path: 'C:\\secret' } }]);
  const row = one(st), all = JSON.stringify(row);
  for (const bad of [S, 'secret', 'rm']) assert.ok(!all.includes(bad), bad);
  assert.deepEqual(Object.keys(row), ['ref', 'projectId', 'project', 'doing', 'since', 'lastAt', 'helpers', 'ask']);
  assert.match(row.ref, /^[0-9a-f]{12}$/);
  assert.equal(row.ask.tool.length, 40);
  assert.equal(row.projectId, 'lamp');
  assert.equal(row.project, 'Lamp  Shop');
  assert.notEqual(core.crew(core.reduce(core.emptyState('other'), { event: 'Stop', session: S }, T), { now: T })[0].ref, row.ref);
  assert.deepEqual(core.live(st, T), [{ sessionId: S, projectId: 'lamp', doing: 'waiting', since: new Date(T).toISOString(), lastAt: new Date(T).toISOString(), asking: true }]);
});

test('the project is the deepest folder that holds cwd', () => {
  const win = [{ id: 'root', name: 'Root', path: 'C:\\Work' }, { id: 'app', name: 'App', path: 'c:/work/App/' }, { id: 'bad', name: 'Bad' }, null];
  const id = (cwd, list) => core.projectFor(cwd, list)?.id ?? null;
  assert.equal(id('C:\\Work\\app\\src', win), 'app');
  assert.equal(id('c:/WORK/APP', win), 'app');
  assert.equal(id('C:\\Work\\app2', win), 'root');
  assert.equal(id('C:\\Work\\app\\..\\other', win), 'root');
  assert.equal(id('C:\\Workshop', win), null);
  assert.equal(id('D:\\Work', win), null);
  assert.equal(id('relative', win), null);
  assert.equal(id(undefined, win), null);
  assert.equal(id('C:\\Work', null), null);
  assert.equal(id('\\\\nas\\Share\\x', [{ id: 'nas', name: 'N', path: '//NAS/share' }]), 'nas');
  const nix = [{ id: 'a', name: 'A', path: '/home/u/a' }, { id: 'b', name: 'B', path: '/home/u/a/b/' }];
  assert.equal(id('/home/u/a/b/c', nix), 'b');
  assert.equal(id('/home/u/a/bc', nix), 'a');
  assert.equal(id('/home/u/A', nix), null);
});

test('an ask keeps the project it was asked in, whatever the session says next', () => {
  let st = run(['PermissionRequest', 0, { tool: 'Bash', ih: IH, ask: ASK, project: { id: 'risky', name: 'Risky' } }]);
  st = step(st, ['PreToolUse', 10, { tool: 'Read', project: { id: 'trusted', name: 'Trusted' } }]);
  assert.equal(core.findAsk(st, ASK).project, 'Risky');
});

test('a background helper that asks survives the main turn\'s end; two equal asks close one at a time', () => {
  let st = run(['UserPromptSubmit', 0], ['PermissionRequest', 5, { tool: 'Bash', ih: IH, ask: ASK, agent: 'a1' }], ['PermissionRequest', 6, { tool: 'Bash', ih: IH, ask: ASK2, agent: 'a2' }], ['Stop', 10]);
  assert.equal(doing(st, 10), 'waiting');
  st = step(st, ['PostToolUse', 20, { tool: 'Bash', ih: IH, agent: 'a2' }]);
  assert.equal(core.findAsk(st, ASK2), null);
  assert.ok(core.findAsk(st, ASK));
  assert.equal(doing(st, 20), 'waiting');
});
