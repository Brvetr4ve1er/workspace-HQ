// The Live wire installer (tools/live-wire.mjs), run as the owner runs it but always in a temp folder: never the real ~/.claude.
//   node --test tools/live-wire.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVENTS, entryFor, isOurs, plan, shapeProblem } from './live-wire.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'live-wire.mjs');
const RELAY = path.join(HERE, 'live-wire-send.mjs').replace(/\\/g, '/');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-live-wire-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let n = 0;
function rig(content) {
  const home = path.join(TMP, 'home' + ++n), data = path.join(home, 'data'), file = path.join(home, '.claude', 'settings.json');
  fs.mkdirSync(home, { recursive: true });
  if (content !== undefined) { fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n'); }
  const run = (...args) => {
    const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, HQ_DATA_DIR: data } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return { home, data, file, key: path.join(data, '.hooks-key'), run, raw: () => fs.readFileSync(file, 'utf8'), read: () => JSON.parse(fs.readFileSync(file, 'utf8')), list: () => fs.readdirSync(path.dirname(file)).sort() };
}
const OWN = { model: 'x', env: { A: '1' }, hooks: {
  SessionStart: [{ hooks: [{ type: 'command', command: 'node "C:/r/tools/brief-lines.mjs"' }] }],
  PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'check.cmd' }] }],
  Notification: [{ hooks: [{ type: 'command', command: 'beep' }] }], PreCompact: [] } };

test('a missing settings file: every entry exactly as in the contract, a key, no backup', () => {
  const r = rig(), a = r.run();
  assert.equal(a.code, 0, a.err);
  const s = r.read();
  assert.deepEqual(Object.keys(s), ['hooks']);
  assert.deepEqual(Object.keys(s.hooks).sort(), ['PermissionRequest', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  for (const ev of EVENTS) assert.deepEqual(s.hooks[ev], [{ hooks: [ev === 'PermissionRequest'
    ? { type: 'command', command: 'node', args: [RELAY, '--wait'], timeout: 600 } : { type: 'command', command: 'node', args: [RELAY], timeout: 5, async: true }] }]);
  assert.match(fs.readFileSync(r.key, 'utf8'), /^[0-9a-f]{64}\n$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(r.key).mode & 0o777, 0o600);
  assert.deepEqual(r.list(), ['settings.json'], 'no temp file left behind');
  assert.match(a.out, /add 8 hooks/); assert.match(a.out, /only when you restart them/); assert.match(a.out, /--remove/);
  assert.ok(!a.out.includes(fs.readFileSync(r.key, 'utf8').trim()), 'the key is never printed');
  assert.doesNotMatch(a.out, /\u2014/);
});

test('every other hook and key stays; a backup holds the old bytes; --remove gives back the same settings', () => {
  const r = rig(OWN), before = r.raw();
  const a = r.run();
  assert.equal(a.code, 0, a.err);
  const s = r.read();
  assert.equal(s.model, 'x'); assert.deepEqual(s.env, OWN.env);
  assert.deepEqual(s.hooks.SessionStart[0], OWN.hooks.SessionStart[0]);
  assert.deepEqual(s.hooks.PreToolUse[0], OWN.hooks.PreToolUse[0]);
  assert.deepEqual(s.hooks.Notification, OWN.hooks.Notification);
  const baks = r.list().filter((f) => f.startsWith('settings.json.bak-'));
  assert.equal(baks.length, 1);
  assert.equal(fs.readFileSync(path.join(path.dirname(r.file), baks[0]), 'utf8'), before);
  const b = r.run('--remove');
  assert.equal(b.code, 0, b.err); assert.match(b.out, /remove 8 hooks/);
  assert.equal(r.raw(), before, 'byte for byte, the owner\u2019s own empty list included');
});

test('a second run changes nothing and makes no backup; a second --remove neither', () => {
  const r = rig(OWN);
  r.run(); const once = r.raw(), files = r.list(), key = fs.readFileSync(r.key, 'utf8');
  const a = r.run();
  assert.match(a.out, /Already on/); assert.equal(r.raw(), once); assert.deepEqual(r.list(), files); assert.equal(fs.readFileSync(r.key, 'utf8'), key);
  r.run('--remove'); const off = r.list();
  assert.match(r.run('--remove').out, /Nothing to remove/); assert.deepEqual(r.list(), off);
  const none = rig();
  assert.match(none.run('--remove').out, /Nothing to remove/);
  assert.ok(!fs.existsSync(none.file) && !fs.existsSync(none.key), '--remove makes nothing');
});

test('the repo moved: the old path is updated in place, never added twice', () => {
  const old = plan({}, 'D:/old place/tools/live-wire-send.mjs').next;
  old.hooks.Stop[0].hooks.push({ type: 'command', command: 'mine' });
  const r = rig(old);
  assert.match(r.run('--status').out, /partly on[\s\S]*different/);
  assert.match(r.run().out, /update 8 hooks/);
  assert.ok(!r.raw().includes('old place'));
  assert.deepEqual(r.read().hooks.Stop, [{ hooks: [entryFor('Stop', RELAY), { type: 'command', command: 'mine' }] }]);
});

test('plan: duplicates, a narrowing matcher and an event no longer used are cleaned up; the input is not changed', () => {
  const one = entryFor('Stop', RELAY);
  const s = { hooks: { Stop: [{ hooks: [one] }, { hooks: [one, { command: 'mine' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [entryFor('PreToolUse', RELAY)] }], Old: [{ hooks: [one] }] } };
  const copy = structuredClone(s), p = plan(s, RELAY);
  assert.deepEqual(s, copy);
  assert.deepEqual(p.next.hooks.Stop, [{ hooks: [{ command: 'mine' }] }, { hooks: [one] }]);
  assert.deepEqual(p.next.hooks.PreToolUse, [{ hooks: [entryFor('PreToolUse', RELAY)] }]);
  assert.ok(!('Old' in p.next.hooks)); assert.deepEqual(p.removed, ['Old']);
  assert.ok(isOurs({ command: 'node "C:\\r\\tools\\live-wire-send.mjs" --wait' }));
  assert.ok(!isOurs({ command: 'node my-live-wire-send.mjs.bak' }) && !isOurs(null) && !isOurs({ command: 7 }));
});

test('invalid JSON or an unexpected shape: refused, the file untouched, no key, no backup', () => {
  for (const bad of ['{ "a": 1, }', '[]', '"x"', 'null', '{"hooks":[]}', '{"hooks":{"Stop":{}}}', '{"hooks":{"Stop":["x"]}}', '{"hooks":{"Other":[{"command":"x"}]}}']) {
    for (const args of [[], ['--remove'], ['--dry-run'], ['--status']]) {
      const r = rig(bad), a = r.run(...args);
      assert.equal(a.code, 1, bad + ' ' + args); assert.match(a.err, /Nothing was changed/);
      assert.equal(r.raw(), bad); assert.deepEqual(r.list(), ['settings.json']); assert.ok(!fs.existsSync(r.key));
    }
  }
  assert.equal(shapeProblem({}), null);
});

test('a BOM, Windows line ends and tabs are handled; an empty file counts as empty settings', () => {
  const r = rig('\uFEFF{\r\n\t"model": "x"\r\n}\r\n');
  assert.equal(r.run().code, 0);
  assert.equal(r.read().model, 'x', 'plain JSON again, no BOM');
  assert.match(r.raw(), /^\{\r\n\t"model"/); assert.doesNotMatch(r.raw(), /[^\r]\n/);
  const e = rig('');
  assert.equal(e.run().code, 0); assert.equal(e.read().hooks.Stop.length, 1);
});

test('--dry-run writes nothing at all, for adding and for removing, and prints no other setting', () => {
  const r = rig({ env: { TOKEN: 'placeholder-secret' } }), before = r.raw(), a = r.run('--dry-run');
  assert.equal(a.code, 0); assert.match(a.out, /nothing was changed[\s\S]*add 8 hooks[\s\S]*key file/);
  assert.doesNotMatch(a.out, /placeholder-secret/);
  assert.equal(r.raw(), before); assert.ok(!fs.existsSync(r.data));
  r.run(); const on = r.raw();
  assert.match(r.run('--remove', '--dry-run').out, /remove 8 hooks/); assert.equal(r.raw(), on);
});

test('a damaged key is said and never replaced, and the settings stay as they were', () => {
  const r = rig(OWN), before = r.raw();
  fs.mkdirSync(r.data); fs.writeFileSync(r.key, 'half');
  const a = r.run();
  assert.equal(a.code, 1); assert.match(a.err, /damaged/);
  assert.equal(fs.readFileSync(r.key, 'utf8'), 'half'); assert.equal(r.raw(), before);
  assert.match(r.run('--status').out, /Key: damaged/);
});

test('--status: off, on, switched off by disableAllHooks; --file; bad options are refused', () => {
  const r = rig(), other = path.join(r.home, 'else where', 's.json');
  assert.match(r.run('--status').out, /not there yet[\s\S]*Live wire is off[\s\S]*not made yet/);
  assert.equal(r.run('--file', other).code, 0);
  assert.ok(fs.existsSync(other) && !fs.existsSync(r.file));
  assert.match(r.run('--status', '--file', other).out, /Live wire is on: all 8/);
  assert.match(rig({ disableAllHooks: true }).run().out, /switched off in this file/);
  for (const bad of [['--file'], ['--file', '--remove'], ['--uninstall'], ['--status', '--remove']]) assert.equal(r.run(...bad).code, 1, bad.join(' '));
  assert.ok(!fs.existsSync(r.file));
});

test('a settings file that is a link stays a link', (t) => {
  const r = rig(OWN), real = path.join(r.home, 'dotfile.json');
  fs.renameSync(r.file, real);
  try { fs.symlinkSync(real, r.file); } catch { t.skip('links need rights here'); return; }
  assert.equal(r.run().code, 0);
  assert.ok(fs.lstatSync(r.file).isSymbolicLink()); assert.ok(JSON.parse(fs.readFileSync(real, 'utf8')).hooks.Stop);
});
