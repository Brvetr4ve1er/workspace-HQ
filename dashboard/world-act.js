// What the map may DO, a closed table (CONTRACT "Live wire", POST /world/act). Every id is found again in main's own files; the
// body only says which row was clicked. Nothing here commits, pushes, sends or touches a Money or Security row.
//
//   create({ dataDir, dismissKey, applyDone, devState, openWorkspace, confirmOpen, mark? }) → { act(body) → { status, body } }
//     set-aside {ref}        dismissKey(key) → { changed }   brief.js's own dismiss: only a row in the top three can be set aside
//     quest-done {id}        applyDone([id]) → boolean       main.js's own: quest-overrides.json, then the scan is recomputed
//     open-workspace {id}    devState(id) === 'allowed', then confirmOpen({name}) → 'open' (native), then the Launcher's openWorkspace(id)
//   findRow(dataDir, ref) → the Brief item | null    a Money or Security row is never found (shared with /world/open)
//
// One use mark ('maps-hq','act') per act that took effect; Open workspace marks nothing here, the Launcher writes its own.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { NEVER_RULES, NEVER_SOURCES } = require('./world-project');
const { findByRef } = require('./assist-bridge-routes');

const ID_RE = /^[\w.-]{1,80}$/;
const REF_RE = /^[0-9a-f]{12}$/;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const arr = (x) => (Array.isArray(x) ? x : []);
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const no = (status, error) => ({ status, body: { ok: false, error } });
const yes = (line) => ({ status: 200, body: { ok: true, line } });

function findRow(dataDir, ref) {
  if (typeof ref !== 'string' || !REF_RE.test(ref)) return null;
  const item = findByRef(readJson(path.join(dataDir, 'brief.json')), ref);
  if (!item || NEVER_SOURCES.has(item.source) || NEVER_RULES.has(item.rule) || /^money-/.test(String(item.rule))) return null;
  return item;
}

function create({ dataDir, dismissKey, applyDone, devState, openWorkspace, confirmOpen, mark = () => {} } = {}) {
  const latest = () => { const s = readJson(path.join(dataDir, 'latest.json')); return isObj(s) ? s : {}; };
  const marked = (answer) => { try { mark(); } catch { /* a usage mark is a bonus */ } return answer; };

  async function setAside({ ref }) {
    const item = findRow(dataDir, ref);
    if (!item) return no(404, 'not on the Brief any more');
    // same rule as the session mailbox (hq_brief_dismiss): an urgent row is set aside in the app itself, never through a key a local process could read
    if (item.severity === 'high') return no(409, 'urgent rows are set aside in WorkspaceHQ itself');
    const brief = readJson(path.join(dataDir, 'brief.json'));
    if (!arr(brief && brief.items).some((x) => isObj(x) && x.key === item.key)) return no(409, 'only the first three Brief rows can be set aside');
    const r = await dismissKey(item.key);
    return isObj(r) && r.changed === true ? marked(yes('Set aside.')) : no(404, 'not on the Brief any more');
  }

  async function questDone({ id }) {
    const q = typeof id === 'string' && ID_RE.test(id) ? arr(latest().quests).find((x) => isObj(x) && x.id === id) : null;
    if (!q || q.completed === true || (q.status && q.status !== 'open')) return no(404, 'not an open quest any more');
    return (await applyDone([q.id])) === true ? marked(yes('Marked done.')) : no(404, 'that quest is already marked done');
  }

  const project = (id) => (typeof id === 'string' && ID_RE.test(id) ? arr(latest().projects).find((x) => isObj(x) && x.id === id) || null : null);
  async function workspace({ id }) {
    const p = project(id);
    if (!p) return no(404, 'not a project of the last scan');
    if ((await devState(p.id)) !== 'allowed') return no(409, 'allow its dev command first, in Settings > Launcher');
    const said = await confirmOpen({ name: p.name || p.id });
    if (said === 'busy') return no(409, 'another question is already open on your PC');
    if (said !== 'open') return no(409, 'not opened: you left it');
    // a scan or a changed command may have landed while the question was up
    if (!project(p.id) || (await devState(p.id)) !== 'allowed') return no(409, 'the project changed while you were asked: nothing was started');
    const r = await openWorkspace(p.id);
    if (isObj(r) && r.ok === true) return yes(String(r.line || 'Opened.').slice(0, 400));
    if (isObj(r) && r.state === 'busy') return no(429, 'too many Open workspace clicks this hour');
    if (isObj(r) && r.state === 'working') return no(409, 'another launch is still running');
    return no(503, String((isObj(r) && r.line) || 'the workspace did not open').slice(0, 400));
  }

  const VERBS = { 'set-aside': setAside, 'quest-done': questDone, 'open-workspace': workspace };
  async function act(body) {
    if (!isObj(body) || typeof body.verb !== 'string' || !Object.hasOwn(VERBS, body.verb)) return no(400, 'unknown verb');
    try { return await VERBS[body.verb](body); } catch { return no(503, 'that did not work: nothing was confirmed'); }
  }
  return { act };
}

module.exports = { create, findRow };
