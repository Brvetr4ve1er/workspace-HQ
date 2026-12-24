// The map's closed verb table (CONTRACT "Live wire", POST /world/act). Invented data, fake effects.
//   node --test dashboard/world-act.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { create, findRow } = require('./world-act.js');
const { refOf } = require('./world-project.js');

const row = (key, rule, source = 'scan') => ({ key, rule, source, text: rule });
function env(over = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'world-act-'));
  const write = (f, v) => fs.writeFileSync(path.join(dataDir, f), JSON.stringify(v));
  write('brief.json', { items: [row('dirty:lamp:2', 'dirty'), row('money-late:b:x', 'money-late', 'money'), row('passwords-reused:a:2', 'passwords-reused', 'security')], overflow: [row('stale:old:9', 'stale')] });
  write('latest.json', { projects: [{ id: 'lamp', name: 'Lamp Shop' }], quests: [{ id: 'q-1', status: 'open' }, { id: 'q-2', completed: true }, { id: 'q-3', status: 'done' }] });
  const log = [];
  const a = create({
    dataDir, mark: () => log.push('mark'),
    dismissKey: async (k) => { log.push('dismiss ' + k); return { changed: true }; },
    applyDone: (ids) => { log.push('done ' + ids); return true; },
    devState: async () => 'allowed', confirmOpen: async (q) => { log.push('ask ' + q.name); return 'open'; },
    openWorkspace: async (id) => { log.push('open ' + id); return { ok: true, line: 'Dev server started.' }; }, ...over,
  });
  return { act: a.act, log, write, dataDir };
}

test('set-aside: the row is found again by ref; Money and Security rows are never found; only the top three', async () => {
  const e = env();
  assert.deepEqual(await e.act({ verb: 'set-aside', ref: refOf('dirty:lamp:2') }), { status: 200, body: { ok: true, line: 'Set aside.' } });
  assert.deepEqual(e.log, ['dismiss dirty:lamp:2', 'mark']);
  for (const k of ['money-late:b:x', 'passwords-reused:a:2', 'made:up:1']) {
    assert.equal(findRow(e.dataDir, refOf(k)), null);
    assert.equal((await e.act({ verb: 'set-aside', ref: refOf(k) })).status, 404);
  }
  assert.equal((await e.act({ verb: 'set-aside', ref: refOf('stale:old:9') })).status, 409);
  assert.equal((await e.act({ verb: 'set-aside', ref: 'dirty:lamp:2' })).status, 404);
  e.write('brief.json', { items: [{ ...row('ci-red:lamp:1', 'ci-red'), severity: 'high' }], overflow: [] });
  assert.equal((await e.act({ verb: 'set-aside', ref: refOf('ci-red:lamp:1') })).status, 409);
  assert.equal(e.log.length, 2);
  const n = env({ dismissKey: async () => ({ changed: false }) });
  assert.equal((await n.act({ verb: 'set-aside', ref: refOf('dirty:lamp:2') })).status, 404);
  assert.deepEqual(n.log, []);
});

test('quest-done: an open quest of the last scan, once', async () => {
  const e = env();
  assert.equal((await e.act({ verb: 'quest-done', id: 'q-1' })).body.ok, true);
  for (const id of ['q-2', 'q-3', 'nope', '../x', ['q-1'], undefined]) assert.equal((await e.act({ verb: 'quest-done', id })).status, 404);
  assert.deepEqual(e.log, ['done q-1', 'mark']);
  const again = env({ applyDone: () => false });
  assert.equal((await again.act({ verb: 'quest-done', id: 'q-1' })).status, 404);
  assert.deepEqual(again.log, []);
});

test('open-workspace: allowed command, then the owner, then the Launcher; no mark of its own', async () => {
  const e = env();
  assert.deepEqual((await e.act({ verb: 'open-workspace', id: 'lamp' })).body, { ok: true, line: 'Dev server started.' });
  assert.deepEqual(e.log, ['ask Lamp Shop', 'open lamp']);
  for (const st of ['unconfirmed', 'refused', 'none']) { const x = env({ devState: async () => st }); assert.equal((await x.act({ verb: 'open-workspace', id: 'lamp' })).status, 409); assert.deepEqual(x.log, []); }
  for (const said of ['left', 'busy']) { const x = env({ confirmOpen: async () => said }); assert.equal((await x.act({ verb: 'open-workspace', id: 'lamp' })).status, 409); assert.deepEqual(x.log, []); }
  let n = 0;
  const changed = env({ devState: async () => (n++ ? 'unconfirmed' : 'allowed') });
  assert.equal((await changed.act({ verb: 'open-workspace', id: 'lamp' })).status, 409);
  assert.deepEqual(changed.log, ['ask Lamp Shop'], 'a command changed during the question starts nothing');
  assert.equal((await e.act({ verb: 'open-workspace', id: 'other' })).status, 404);
  const states = { busy: 429, working: 409, failed: 503 };
  for (const [state, status] of Object.entries(states)) assert.equal((await env({ openWorkspace: async () => ({ ok: false, line: '', state }) }).act({ verb: 'open-workspace', id: 'lamp' })).status, status);
});

test('the table is closed, and a throwing effect is an error in words', async () => {
  const e = env();
  for (const b of [null, [], {}, { verb: 'push', id: 'lamp' }, { verb: 'constructor' }, { verb: '__proto__' }]) assert.equal((await e.act(b)).status, 400);
  assert.deepEqual(e.log, []);
  const t = await env({ applyDone: () => { throw new Error('C:/secret'); } }).act({ verb: 'quest-done', id: 'q-1' });
  assert.equal(t.status, 503); assert.ok(!JSON.stringify(t).includes('secret'));
});
