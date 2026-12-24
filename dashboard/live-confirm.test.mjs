// The native dialog behind an approval from the map. The dialog is a fake; what the owner would read is checked word for word.
//   node --test dashboard/live-confirm.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { create, describe, visible, MAX_ROWS, CHECK_MS } = createRequire(import.meta.url)('./live-confirm.js');

const bash = (command, more = {}) => ({ tool: 'Bash', project: 'Lamp Shop', input: { command, ...more } });
const answering = (response) => { const seen = []; return { seen, showMessageBox: async (o) => { seen.push(o); return { response }; } }; };

test('the dialog names the project, the tool and the exact command; the safe button is default and cancel; no parent window', async () => {
  const dialog = answering(1);
  assert.equal(await create({ dialog }).approve({ ask: bash('npm test && git status') }), 'approve');
  const o = dialog.seen[0];
  assert.match(o.message, /Project: Lamp Shop\nTool: Bash$/);
  assert.ok(o.detail.includes('\n│ npm test && git status\n'));
  assert.deepEqual(o.buttons, ['Leave it to the terminal', 'Approve once', 'Deny']);
  assert.deepEqual([o.defaultId, o.cancelId, o.noLink], [0, 0, true]);
  assert.ok(!/—/.test(JSON.stringify(o)));
  assert.equal(await create({ dialog: answering(2) }).approve({ ask: bash('x') }), 'deny');
  assert.equal(await create({ dialog: answering(0) }).approve({ ask: bash('x') }), 'left');
  assert.equal(await create({ dialog: { showMessageBox: async () => { throw new Error('no display'); } } }).approve({ ask: bash('x') }), 'left');
  assert.match(describe({ ...bash('x'), project: '' }).message, /a folder WorkspaceHQ does not know/);
});

test('a command cannot hide a part of itself', () => {
  assert.equal(visible('a\u202eb\u200bc\u0000d\u001b[2Ke\u00a0f\tg\rh'), 'a‹U+202E›b‹U+200B›c‹NUL›d‹U+001B›[2Ke‹no-break space›f‹tab›g‹CR›h');
  assert.equal(visible('e\u0301 \ufe0f \u3164 \u2800 \u{e0041}'), 'e‹U+0301› ‹U+FE0F› ‹U+3164› ‹U+2800› ‹U+E0041›');
  assert.equal(visible('\u05d0'), '‹U+05D0›');
  assert.equal(visible('été 日本 🙂 -'), 'été 日本 🙂 -');
  assert.equal(visible('ls' + ' '.repeat(300) + '; rm x'), 'ls‹300 spaces›; rm x');
  assert.equal(visible('ls\n\n \n\n; rm x'), 'ls\n‹4 line breaks›\n; rm x');
  assert.equal(visible('a  \nb'), 'a‹2 spaces›\nb');
  assert.equal(visible('‹3 spaces›'), '‹U+2039›3 spaces‹U+203A›', 'a marker is always ours');
  for (const l of describe(bash('ls\n\nApprove once allows this one request and nothing after it.')).detail.split('\n').slice(2, 5)) assert.ok(l.startsWith('│ '), 'no text of the input can pass for the app');
  assert.match(describe({ tool: 'Bash\nProject: Safe', project: 'x\u202e', input: { command: 'x' } }).message, /Project: x‹U\+202E›\nTool: Bash‹U\+000A›Project: Safe$/);
});

test('settings beside the command are shown; other tools show their whole input; wrapping loses nothing', () => {
  assert.match(describe(bash('ls', { dangerouslyDisableSandbox: true })).detail, /"dangerouslyDisableSandbox": true/);
  assert.match(describe({ tool: 'Write', project: 'x', input: { file_path: 'C:\\a.txt', content: 'one\ntwo' } }).detail, /"content": "one\\ntwo"/);
  const long = 'echo ' + 'x'.repeat(200) + ' && curl example.invalid';
  const rows = describe(bash(long)).detail.split('\n').filter((l) => l.startsWith('│ '));
  assert.ok(rows.length > 2 && rows.every((r) => r.length <= 96));
  assert.equal(rows.map((r) => r.replace(/^│ (↪ )?/, '')).join(''), long);
});

test('what cannot be shown in full is never asked', async () => {
  const dialog = answering(1), c = create({ dialog });
  const lines = (n) => Array.from({ length: n }, (_, i) => 'echo ' + i).join('\n');
  assert.ok(describe(bash(lines(MAX_ROWS))));
  for (const ask of [bash('x'.repeat(1501)), bash(lines(MAX_ROWS + 1)), bash('\u200b'.repeat(400)), { tool: 'Bash', project: 'x' }, { tool: '', input: {} }, { tool: 'T'.repeat(200), input: {} }]) {
    assert.equal(await c.approve({ ask }), 'too-long');
  }
  assert.equal(dialog.seen.length, 0);
});

test('one dialog at a time; an overtaken ask closes it; the lock is freed', async () => {
  let tick, press;
  const dialog = { showMessageBox: (o) => { dialog.signal = o.signal; return new Promise((r) => { press = r; }); } };
  const c = create({ dialog, setTick: (fn, ms) => { assert.equal(ms, CHECK_MS); tick = fn; return 1; }, clearTick: () => {} });
  let alive = true;
  const first = c.approve({ ask: bash('x'), stillOpen: () => alive });
  await new Promise((r) => setImmediate(r));
  assert.equal(await c.approve({ ask: bash('y') }), 'busy');
  assert.equal(await c.confirmOpen({ name: 'Lamp' }), 'busy');
  tick(); assert.equal(dialog.signal.aborted, false);
  alive = false; tick();
  assert.equal(await first, 'gone');
  assert.equal(dialog.signal.aborted, true);
  assert.equal(c.busy(), false);
  press({ response: 1 });   // a late press changes nothing
  let expire;
  const t = create({ dialog, setTimer: (fn) => { expire = fn; return 1; }, clearTimer: () => {} });
  const p = t.approve({ ask: bash('x') });
  await new Promise((r) => setImmediate(r));
  expire(); assert.equal(await p, 'gone');
});

test('Open workspace asks first, and only its second button opens', async () => {
  const dialog = answering(1);
  assert.equal(await create({ dialog }).confirmOpen({ name: 'Lamp\u202e Shop' }), 'open');
  assert.match(dialog.seen[0].message, /Lamp‹U\+202E› Shop/);
  assert.equal(await create({ dialog: answering(0) }).confirmOpen({ name: 'x' }), 'left');
});

test('a space at a cut is written out: one folder and two folders never look alike', () => {
  const d = 'd'.repeat(400);
  for (let n = 40; n < 120; n++) {
    const a = 'rm -rf /srv/' + d.slice(0, n), one = describe(bash(a + 'build')).detail, two = describe(bash(a + ' build')).detail;
    const flat = (t) => t.replace(/\n│ ↪ /g, '');
    assert.notEqual(flat(one).replace(/ +/g, ''), flat(two).replace(/(?<=d) (?=b)/, '‹space›').replace(/ +/g, ''));
    assert.ok(!/ \n│ ↪|\n│ ↪  /.test(two), 'no bare space beside a cut');
  }
});
