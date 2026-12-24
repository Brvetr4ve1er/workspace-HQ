// Switches the Live wire on: adds the hooks that let Claude Code tell WorkspaceHQ what its sessions are doing (docs/sync/CONTRACT.md "Live wire").
// The OWNER runs this by hand; the app never writes Claude settings. It touches only its own entries, keeps every other hook and key,
// backs the file up before a write, and refuses a file it cannot read safely without changing anything.
//   node tools/live-wire.mjs                 adds or repairs the entries in ~/.claude/settings.json
//   node tools/live-wire.mjs --status        says what is there, changes nothing
//   node tools/live-wire.mjs --remove        takes out only these entries
//   node tools/live-wire.mjs --dry-run       says what would change, changes nothing (also with --remove)
//   node tools/live-wire.mjs --file <path>   another settings file
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Stop', 'SessionEnd'];
const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), '..');

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const slashes = (p) => String(p).replace(/\\/g, '/');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function entryFor(event, relay) {
  return event === 'PermissionRequest'
    ? { type: 'command', command: 'node', args: [relay, '--wait'], timeout: 600 }
    : { type: 'command', command: 'node', args: [relay], timeout: 5, async: true };
}

/** One of ours, wherever the repo was when it was written. */
export const isOurs = (h) => isObj(h) && [h.command, ...(Array.isArray(h.args) ? h.args : [])].some((a) => typeof a === 'string' && /(^|[\\/"'\s])live-wire-send\.mjs(["'\s]|$)/.test(a));

/** Words for what is wrong with the shape, or null. Checked over every event, so nothing is ever half written. */
export function shapeProblem(s) {
  if (!isObj(s)) return 'it does not hold a settings object';
  if (s.hooks === undefined) return null;
  if (!isObj(s.hooks)) return '"hooks" is not an object';
  for (const [ev, groups] of Object.entries(s.hooks)) {
    if (!Array.isArray(groups)) return 'hooks.' + ev + ' is not a list';
    for (const g of groups) if (!isObj(g) || !Array.isArray(g.hooks)) return 'hooks.' + ev + ' holds an entry without a list of hooks';
  }
  return null;
}

const matchesAll = (g) => g.matcher === undefined || g.matcher === '' || g.matcher === '*';
const oursIn = (groups) => (groups || []).flatMap((g) => g.hooks.filter(isOurs).map((h) => ({ g, h })));

function strip(hooks, ev) {
  const groups = hooks[ev];
  if (!oursIn(groups).length) return;
  const left = [];
  for (const g of groups) {
    if (!g.hooks.some(isOurs)) { left.push(g); continue; }
    const rest = g.hooks.filter((h) => !isOurs(h));
    if (rest.length) left.push({ ...g, hooks: rest });
  }
  if (left.length) hooks[ev] = left; else delete hooks[ev];
}

/** PURE. → { next, added:[event], updated:[event], removed:[event] }; `settings` is not changed. */
export function plan(settings, relay, { remove = false } = {}) {
  const next = structuredClone(settings);
  const added = [], updated = [], removed = [];
  const known = isObj(next.hooks) ? Object.keys(next.hooks) : [];
  for (const ev of remove ? known : known.filter((k) => !EVENTS.includes(k))) {
    if (!oursIn(next.hooks[ev]).length) continue;
    strip(next.hooks, ev); removed.push(ev);
  }
  if (remove) {
    if (removed.length && !Object.keys(next.hooks).length) delete next.hooks;
    return { next, added, updated, removed };
  }
  next.hooks ??= {};
  for (const ev of EVENTS) {
    const want = entryFor(ev, relay), found = oursIn(next.hooks[ev]);
    if (found.length === 1 && matchesAll(found[0].g)) {
      if (same(found[0].h, want)) continue;
      const list = found[0].g.hooks;
      list[list.indexOf(found[0].h)] = want;
      updated.push(ev);
      continue;
    }
    strip(next.hooks, ev);   // twice there, or behind a matcher that hides most tools: one clean entry instead
    (next.hooks[ev] ??= []).push({ hooks: [want] });
    (found.length ? updated : added).push(ev);
  }
  return { next, added, updated, removed };
}

class Refusal extends Error {}

function readSettings(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { raw: null, settings: {} };
    throw new Refusal('Nothing was changed: ' + file + ' cannot be read (' + e.code + ').');
  }
  const text = raw.replace(/^\uFEFF/, '');
  let settings;
  try { settings = text.trim() ? JSON.parse(text) : {}; } catch (e) { throw new Refusal('Nothing was changed: ' + file + ' is not valid JSON (' + e.message + ').'); }
  const bad = shapeProblem(settings);
  if (bad) throw new Refusal('Nothing was changed: ' + file + ' has a shape this tool does not know: ' + bad + '.');
  return { raw, settings };
}

/** 'ok' | 'missing' | 'damaged' */
function keyState(file) {
  try { return /^[0-9a-f]{64}$/.test(fs.readFileSync(file, 'utf8').trim()) ? 'ok' : 'damaged'; }
  catch (e) { return e.code === 'ENOENT' ? 'missing' : 'damaged'; }
}
function ensureKey(file) {
  if (keyState(file) !== 'missing') return keyState(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.writeFileSync(file, crypto.randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }   // the app made it first: use that one
  return keyState(file);
}

/** Backup, then a new file moved into place. A settings file that is a link stays a link. Returns the backup path or null. */
function writeSettings(file, raw, next) {
  const text = raw ? raw.replace(/^\uFEFF/, '') : '';
  const indent = (/^\{\r?\n([ \t]+)"/.exec(text) || [])[1] || 2;
  let out = JSON.stringify(next, null, indent) + '\n';
  if (/\r\n/.test(text)) out = out.replace(/\n/g, '\r\n');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const real = raw === null ? file : fs.realpathSync(file);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let bak = null;
  if (raw !== null) { bak = file + '.bak-' + stamp; fs.copyFileSync(real, bak, fs.constants.COPYFILE_EXCL); }
  const tmp = real + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  try {
    fs.writeFileSync(tmp, out, { flag: 'wx', mode: raw === null ? 0o600 : fs.statSync(real).mode & 0o777 });
    let still = null;
    try { still = fs.readFileSync(real, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (still !== raw) throw new Refusal('Nothing was changed: ' + file + ' was changed by something else just now. Run this again.');
    fs.renameSync(tmp, real);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  return bak;
}

function parseArgs(argv) {
  const o = { file: path.join(os.homedir(), '.claude', 'settings.json') };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dry = true;
    else if (a === '--remove') o.remove = true;
    else if (a === '--status') o.status = true;
    else if (a === '--file' && argv[i + 1] && !argv[i + 1].startsWith('--')) o.file = path.resolve(argv[++i]);
    else throw new Refusal('Nothing was changed: ' + (a === '--file' ? '--file needs a path' : 'unknown option ' + a) + '. Use --status, --dry-run, --remove or --file <path>.');
  }
  if (o.status && (o.remove || o.dry)) throw new Refusal('Nothing was changed: --status goes alone (or with --file).');
  return o;
}

function run(argv, say) {
  const o = parseArgs(argv);
  const relay = slashes(path.join(ROOT, 'tools', 'live-wire-send.mjs'));
  const keyFile = path.join(process.env.HQ_DATA_DIR || path.join(ROOT, 'data'), '.hooks-key');
  const { raw, settings } = readSettings(o.file);
  const p = plan(settings, relay, { remove: o.remove });
  const n = (list) => list.length + (list.length === 1 ? ' hook' : ' hooks');
  const off = () => { if (settings.disableAllHooks === true) say('Hooks are switched off in this file ("disableAllHooks": true), so nothing will arrive until that is removed.'); };

  if (o.status) {
    say('Settings file: ' + o.file + (raw === null ? ' (not there yet)' : ''));
    const there = EVENTS.filter((ev) => oursIn((settings.hooks || {})[ev]).length);
    if (!there.length) say('The Live wire is off: none of its hooks are there.');
    else if (!p.added.length && !p.updated.length && !p.removed.length) say('The Live wire is on: all ' + EVENTS.length + ' hooks are there.');
    else {
      say('The Live wire is only partly on. Run node tools/live-wire.mjs to repair it.');
      if (p.added.length) say('  missing: ' + p.added.join(', '));
      if (p.updated.length) say('  different (another folder or an older form): ' + p.updated.join(', '));
      if (p.removed.length) say('  no longer used: ' + p.removed.join(', '));
    }
    say('Key: ' + { ok: 'there', missing: 'not made yet', damaged: 'damaged. Delete ' + keyFile + ' and run node tools/live-wire.mjs' }[keyState(keyFile)] + '.');
    off();
    return 0;
  }

  const lines = [];
  if (p.added.length) lines.push('add ' + n(p.added) + ': ' + p.added.join(', '));
  if (p.updated.length) lines.push('update ' + n(p.updated) + ': ' + p.updated.join(', '));
  if (p.removed.length) lines.push('remove ' + n(p.removed) + ': ' + p.removed.join(', '));

  if (o.dry) {
    say(lines.length ? 'Dry run, nothing was changed. This would, in ' + o.file + ':' : 'Dry run: there is nothing to change in ' + o.file + '.');
    for (const l of lines) say('  ' + l);
    if (!o.remove && lines.length) say('Every hook runs: node ' + relay + ' (PermissionRequest also gets --wait)');
    if (!o.remove && keyState(keyFile) !== 'ok') say(keyState(keyFile) === 'missing' ? 'It would also make the key file ' + keyFile + '.' : 'The key file is damaged, so it would stop there: ' + keyFile);
    return 0;
  }

  if (!o.remove && ensureKey(keyFile) !== 'ok') {
    throw new Refusal('Nothing was changed: the key file is damaged and is never replaced for you: ' + keyFile + '\nDelete it, run this again, then restart WorkspaceHQ.');
  }
  if (!lines.length) {
    say(o.remove ? 'Nothing to remove: the Live wire is not in ' + o.file + '.' : 'Already on: nothing was changed in ' + o.file + '.');
    if (!o.remove) off();
    return 0;
  }
  const bak = writeSettings(o.file, raw, p.next);
  say('Changed ' + o.file + ':');
  for (const l of lines) say('  ' + l);
  if (bak) say('Backup: ' + bak);
  if (o.remove) say('Your other hooks and settings are as they were. Claude sessions that are already open may keep reporting until you restart them.');
  else {
    say('Your other hooks and settings are as they were. Claude sessions that are already open pick this up only when you restart them.');
    say('To undo: node tools/live-wire.mjs --remove' + (argv.includes('--file') ? ' --file "' + o.file + '"' : ''));
    off();
  }
  return 0;
}

const isMain = (() => { try { return fs.realpathSync(process.argv[1] || '') === fs.realpathSync(SELF); } catch { return false; } })();
if (isMain) {
  try { process.exitCode = run(process.argv.slice(2), (l) => console.log(l)); }
  catch (e) { console.error(e instanceof Refusal ? e.message : 'Stopped: ' + ((e && e.message) || e)); process.exitCode = 1; }
}
