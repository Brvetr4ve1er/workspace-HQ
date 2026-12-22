// node --test collector/lib/claude-cli.test.mjs  (no real program is run: every seam is injected)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { candidates, findClaude, explainClaudeFailure } from './claude-cli.mjs';

const env = { HQ_CLAUDE_NPM_DIR: path.join('X:', 'fake-npm') };

test('candidates: the real binary first (no shell), then the npm shim and the bare name through a shell', () => {
  const c = candidates(env);
  assert.deepEqual(c.map((x) => x.shell), [false, true, true]);
  assert.ok(c[0].cmd.endsWith('claude.exe'));
  assert.ok(c[1].cmd.endsWith('claude.cmd'));
  assert.equal(c[2].cmd, 'claude');
});

test('findClaude picks the real binary when it exists and answers', () => {
  const seen = [];
  const got = findClaude({ env, existsSync: () => true, probe: (cmd, shell) => { seen.push([cmd, shell]); } });
  assert.equal(got.shell, false);
  assert.equal(seen.length, 1);
});

test('findClaude skips a missing binary without probing it and falls to the shim', () => {
  const seen = [];
  const got = findClaude({ env, existsSync: () => false, probe: (cmd, shell) => { seen.push(cmd); } });
  assert.equal(got.shell, true);
  assert.ok(got.cmd.endsWith('claude.cmd'));
  assert.equal(seen.length, 1, 'the binary was never probed');
});

test('findClaude moves on when a probe throws, and returns null when nothing answers', () => {
  let n = 0;
  const got = findClaude({ env, existsSync: () => true, probe: () => { if (++n < 3) throw new Error('no'); } });
  assert.equal(got.cmd, 'claude');
  assert.equal(findClaude({ env, existsSync: () => true, probe: () => { throw new Error('no'); } }), null);
});

test('explainClaudeFailure says which of the four things happened, in a plain sentence', () => {
  assert.equal(explainClaudeFailure(null).reason, 'no-cli');
  const t = explainClaudeFailure({ error: { code: 'ETIMEDOUT' }, status: null }, { timeoutMs: 90000 });
  assert.equal(t.reason, 'timeout');
  assert.match(t.text, /after 90 seconds/);
  const x = explainClaudeFailure({ status: 1, stderr: 'Not logged in\n   please run login' });
  assert.equal(x.reason, 'exit');
  assert.match(x.text, /exited with code 1 \(Not logged in please run login\)/);
  assert.equal(explainClaudeFailure({ status: 0, stdout: '   ' }).reason, 'empty');
  assert.equal(explainClaudeFailure({ error: { code: 'ENOENT' }, status: null }).reason, 'exit');
});

test('the error text is cut short and a missing exit code reads as unknown', () => {
  const long = explainClaudeFailure({ status: 2, stderr: 'x'.repeat(500) });
  assert.ok(long.text.length < 260);
  assert.match(explainClaudeFailure({ status: null }).text, /code unknown/);
});
