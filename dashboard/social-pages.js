// SPDX-License-Identifier: MIT (browser-bridge/providers/LICENSE)
// Shared by the main process and the stdio MCP. All outbox mutations hold this
// short cross-process lock. It covers only synchronous reads + renames, never a network call.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const dir = (root) => path.join(root, 'social');
const pagesFile = (root) => path.join(dir(root), 'facebook-pages.json');
const outboxFile = (root) => path.join(dir(root), 'outbox.json');
function read(file, empty) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return empty; throw e; }
}
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + randomUUID();
  try { fs.writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 }); fs.renameSync(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
}
function withLock(root, fn) {
  fs.mkdirSync(dir(root), { recursive: true });
  const lock = path.join(dir(root), '.outbox-lock');
  try { fs.mkdirSync(lock); }
  catch (e) { if (e.code === 'EEXIST') throw new Error('Outbox busy. Try again.'); throw e; }
  try { return fn(); } finally { fs.rmdirSync(lock); }
}
const idOk = (id) => typeof id === 'string' && /^[1-9]\d{0,29}$/.test(id);
const clip = (x, n) => typeof x === 'string' ? x.slice(0, n) : '';
function cleanPages(body) {
  if (!Array.isArray(body?.pages) || body.pages.length > 30) throw new Error('Invalid Page snapshot.');
  const ids = new Set();
  return body.pages.map((p) => {
    if (!idOk(p?.id) || ids.has(p.id) || !clip(p.name, 160).trim() || !Array.isArray(p.posts)) throw new Error('Invalid Page identity.');
    ids.add(p.id);
    return { id: p.id, name: clip(p.name, 160), readAt: clip(p.readAt, 40), readError: p.readError === true,
      posts: p.posts.slice(0, 5).map((post) => ({ id: clip(post?.id, 80), text: clip(post?.text, 500), at: clip(post?.at, 40) })) };
  });
}
function saveSnapshot(root, body) {
  write(pagesFile(root), { updated: new Date().toISOString(), pages: cleanPages(body) });
}
function list(root) {
  const snapshot = read(pagesFile(root), { updated: null, pages: [] });
  return { updated: snapshot.updated, pages: cleanPages(snapshot) };
}
function pageDraft(root, target, text, by) {
  if (!idOk(target) || typeof text !== 'string' || !text.trim() || text.trim().length > 3000) throw new Error('Choose a Page and enter 1–3000 characters.');
  const page = list(root).pages.find((p) => p.id === target);
  if (!page) throw new Error('Refresh the Page in the paired browser first.');
  const at = new Date().toISOString();
  return { id: 'ob-' + randomUUID(), platform: 'facebook-page', op: 'post', target, title: page.name,
    text: text.trim(), reply_to: null, status: 'staged', staged_at: at, sent_at: null, result: null, error: null, by };
}
function stage(root, target, text, by) {
  return withLock(root, () => {
    const draft = pageDraft(root, target, text, by);
    const file = outboxFile(root);
    const queue = read(file, { actions: [] });
    if (!Array.isArray(queue?.actions)) throw new Error('Cannot read the outbox.');
    queue.actions.push(draft);
    queue.updated = draft.staged_at;
    write(file, queue);
    return { ok: true, id: draft.id, platform: draft.platform, target, op: 'post', status: 'staged' };
  });
}
function view(root) {
  const snapshot = list(root);
  const queue = read(outboxFile(root), { actions: [] });
  if (!Array.isArray(queue?.actions)) throw new Error('Cannot read the outbox.');
  const drafts = queue.actions.filter((a) => a?.platform === 'facebook-page').slice(-15).reverse().map((a) => ({
    id: clip(a.id, 80), page: clip(a.title,160), target: clip(a.target,30), text: clip(a.text,140), status: clip(a.status,20),
  }));
  return { ...snapshot, drafts };
}
function init({ ipcMain, dataDir, getWin, useMark }) {
  const { fromMain } = require('./main-gate');
  const handle = (name, fn) => ipcMain.handle(name, (event, ...args) => {
    if (!fromMain(event, getWin)) return { error: 'Open the main Workspace HQ window.' };
    try { return fn(...args); } catch (e) { return { error: (e.code || e instanceof SyntaxError) ? 'Could not read or save the local social data.' : e.message }; }
  });
  handle('hq:pages:read', () => view(dataDir));
  handle('hq:pages:stage', (id, text) => {
    const result = stage(dataDir, id, text, 'desktop');
    useMark('social-pages', 'act');
    return result;
  });
}
module.exports = { withLock, saveSnapshot, list, stage, view, init };
