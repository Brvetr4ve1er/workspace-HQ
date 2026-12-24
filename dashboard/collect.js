// Cosmos › Collect, main side (plan docs/superpowers/plans/2026-12-18-collect-view.md; IPC-CONTRACT "Collect — a view inside Cosmos").
// Paste one link, Look, then Save ONE file per click into Downloads/WorkspaceHQ/grabs/<site>/ (the Bridge's folder and naming rule),
// after which Cosmos adds it as a clip through its own addClip. This is the app's first outbound fetch of a link the owner pastes:
// every request goes through collect/net.js (http(s) only, public addresses only, pinned lookup, re-checked redirects, bounded).
//
//   create({ grabRoot, addClip, allowPrivate?, now?, fsApi?, log? }) -> { scan(url), preview(id), save(id) }
//   init({ ipcMain, getWin, grabRoot, addClip, log? }) -> the same object; registers the three channels, main window only
//
//   hq:collect:scan    { url }  -> { page, source, capability, title, candidates:[public], skipped:{audio,other}, warnings, next, error }
//   hq:collect:preview { id }   -> { dataUrl } | { error }      only a candidate main itself marked previewable
//   hq:collect:save    { id }   -> { ok:true, name, site, cosmos:'added'|'duplicate'|'no-folder'|'failed' } | { error }
//
// The renderer never sees a source URL: candidates cross as 16-hex ids, kept here for the latest Look only. Nothing here logs a URL,
// a query string or a header. Limits: 30 Looks, 400 previews, 60 Saves an hour; one Look and one Save at a time.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fromMain } = require('./main-gate');
const { look, LIMITS } = require('./collect/resolve');
const { request, readBounded, hostSlot } = require('./collect/net');
const { decideType } = require('./collect/sniff');
const { UmcError, toPublic, fromStatus } = require('./collect/errors');
const { keptExt, fileName, freeName } = require('./collect/names');

const HOUR_MS = 3600e3;
const MAX_SAVE_BYTES = 64 * 1024 * 1024;     // = cosmos/clips.mjs MAX_CLIP_BYTES
const MAX_PREVIEW_BYTES = 3 * 1024 * 1024;
const PREVIEW_UNDER = 1.5 * 1024 * 1024;     // only files known to be smaller are offered a preview
const PREVIEW_COUNT = 12;
const PER_HOUR = Object.freeze({ scan: 30, preview: 400, save: 60 });
const NOT_HERE = 'not available here';
const ID_RE = /^[0-9a-f]{16}$/;

const words = (e) => { const p = toPublic(e); return { code: p.code, words: p.next ? `${p.message} ${p.next}` : p.message }; };
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

function create({ grabRoot, addClip, allowPrivate = false, now = () => Date.now(), fsApi = fs, log = () => {} } = {}) {
  let latest = new Map();     // id -> internal candidate of the latest Look
  let pageTitle = '';
  let looking = false, saving = false;
  const marks = { scan: [], preview: [], save: [] };
  const underCap = (k) => {
    const t = now();
    marks[k] = marks[k].filter((x) => t - x < HOUR_MS);
    if (marks[k].length >= PER_HOUR[k]) return false;
    marks[k].push(t);
    return true;
  };

  function toPublicCandidate(c) {
    const kind = c.kind === 'image' || c.kind === 'video' ? c.kind : null;
    const { site, name } = fileName(hostOf(c.sourceUrl), c.sourceUrl, kind || 'image', c.mime);
    let problem = c.problem || null;
    if (!problem && c.probed && c.mime && c.trusted === 'bytes' && !keptExt(c.mime)) problem = words(new UmcError('NOT_KEPT'));
    if (!problem && c.bytes != null && c.bytes > MAX_SAVE_BYTES) problem = words(new UmcError('FILE_TOO_LARGE'));
    return {
      id: c.id, kind, site, name,
      mime: c.mime || null, width: c.width || null, height: c.height || null, bytes: c.bytes == null ? null : c.bytes,
      quality: c.quality || 'unknown', via: Array.isArray(c.via) ? c.via.slice(0, 3).join(', ') : '',
      dimsFrom: c.dimsFrom || null, previewable: false, problem,
    };
  }

  async function scan(input) {
    if (typeof input !== 'string' || !input.trim() || input.length > 2048) return { error: words(new UmcError('INVALID_URL')) };
    if (looking) return { error: words(new UmcError('BUSY', '', null)) };
    if (!underCap('scan')) return { error: words(new UmcError('LIMIT')) };
    looking = true;
    try {
      const r = await look(input.trim(), { allowPrivate });
      const skipped = { audio: 0, other: 0 };
      const keep = [];
      const map = new Map();
      let previews = 0;
      for (const c of r.candidates) {
        if (c.kind === 'audio') { skipped.audio++; continue; }
        if (c.kind !== 'image' && c.kind !== 'video') { skipped.other++; continue; }
        const p = toPublicCandidate(c);
        if (!p.problem && p.kind === 'image' && c.trusted === 'bytes' && keptExt(c.mime) && p.bytes != null && p.bytes < PREVIEW_UNDER && previews < PREVIEW_COUNT) {
          p.previewable = true; c.previewable = true; previews++;
        }
        map.set(c.id, c);
        keep.push(p);
      }
      latest = map;
      pageTitle = String(r.title || '').slice(0, 500);
      let error = r.error ? { code: r.error.code, words: r.error.next ? `${r.error.message} ${r.error.next}` : r.error.message } : null;
      if (!error && !keep.length) error = words(new UmcError('NO_MEDIA_FOUND'));
      return {
        page: r.page ? safePage(r.page) : null, source: r.source, capability: r.capability, title: pageTitle,
        candidates: keep, skipped, warnings: r.warnings.map((w) => ({ code: w.code, words: w.words })), next: r.next || '', error,
      };
    } catch (e) {
      log('collect: look failed: ' + toPublic(e).code);
      return { error: words(e) };
    } finally { looking = false; }
  }

  async function preview(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return { error: words(new UmcError('INVALID_URL')) };
    const c = latest.get(id);
    if (!c || !c.previewable) return { error: { code: 'NO_PREVIEW', words: 'No preview for this one.' } };
    if (!underCap('preview')) return { error: words(new UmcError('LIMIT')) };
    const url = c.finalUrl || c.sourceUrl;
    const release = await hostSlot(hostOf(url), 2);
    try {
      const r = await request(url, { allowPrivate, timeoutMs: 12000, headers: { accept: 'image/*' } });
      if (r.status >= 400) { r.res.resume(); throw fromStatus(r.status, r.headers); }
      const cl = Number(r.headers['content-length'] || 0);
      if (cl > MAX_PREVIEW_BYTES) { r.res.destroy(); throw new UmcError('FILE_TOO_LARGE', 'preview'); }
      const { buf } = await readBounded(r.res, MAX_PREVIEW_BYTES);
      const t = decideType(buf, r.headers['content-type'], '');
      if (t.kind !== 'image' || t.trusted !== 'bytes' || !keptExt(t.mime)) throw new UmcError('UNSUPPORTED_MEDIA', 'not a picture');
      return { dataUrl: `data:${t.mime};base64,${buf.toString('base64')}` };
    } catch (e) { return { error: words(e) }; }
    finally { release(); }
  }

  // The site folder must be a real folder inside the grab folder (never a link that leads elsewhere).
  function siteDir(site) {
    const root = path.resolve(grabRoot);
    const dir = path.join(root, site);
    if (path.dirname(dir) !== root) throw new UmcError('INVALID_URL', 'site folder');
    fsApi.mkdirSync(dir, { recursive: true });
    const st = fsApi.lstatSync(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new UmcError('FILE_CONFLICT', 'site folder is not a plain folder');
    const realRoot = fsApi.realpathSync(root), realDir = fsApi.realpathSync(dir);
    if (path.dirname(realDir) !== realRoot) throw new UmcError('FILE_CONFLICT', 'site folder is outside the grab folder');
    return dir;
  }

  // Exclusive write: <name>.part-<rand> first, then a hard link to the free name (fails if taken), then the part is removed.
  function writeExclusive(dir, name, buf) {
    const part = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.part`);
    fsApi.writeFileSync(part, buf, { flag: 'wx' });
    try {
      if (fsApi.statSync(part).size !== buf.length) throw new UmcError('INTEGRITY_CHECK_FAILED', 'disk size');
      for (let tries = 0; tries < 5; tries++) {
        const free = freeName(dir, name, (p) => fsApi.existsSync(p));
        if (!free) throw new UmcError('FILE_CONFLICT');
        const dest = path.join(dir, free);
        try { fsApi.linkSync(part, dest); return free; }
        catch (e) {
          if (e && e.code === 'EEXIST') continue;
          try { fsApi.copyFileSync(part, dest, fs.constants.COPYFILE_EXCL); return free; }
          catch (e2) { if (e2 && e2.code === 'EEXIST') continue; throw e2; }
        }
      }
      throw new UmcError('FILE_CONFLICT');
    } finally { try { fsApi.unlinkSync(part); } catch { /* already gone */ } }
  }

  async function save(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) return { error: words(new UmcError('INVALID_URL')) };
    const c = latest.get(id);
    if (!c) return { error: { code: 'GONE', words: 'That file is not in the latest Look. Look again.' } };
    if (typeof grabRoot !== 'string' || !grabRoot) return { error: { code: 'NO_FOLDER', words: 'The grab folder is not available.' } };
    if (saving) return { error: words(new UmcError('BUSY')) };
    if (!underCap('save')) return { error: words(new UmcError('LIMIT')) };
    saving = true;
    const url = c.finalUrl || c.sourceUrl;
    let release = null;
    try {
      release = await hostSlot(hostOf(url), 2);
      const r = await request(url, { allowPrivate, timeoutMs: 15000 });
      if (r.status >= 400) { r.res.resume(); throw fromStatus(r.status, r.headers); }
      if (r.status !== 200) { r.res.resume(); throw new UmcError('SOURCE_UNAVAILABLE', `HTTP ${r.status}`); }
      const cl = /^\d+$/.test(String(r.headers['content-length'] || '')) ? Number(r.headers['content-length']) : null;
      if (cl != null && cl > MAX_SAVE_BYTES) { r.res.destroy(); throw new UmcError('FILE_TOO_LARGE'); }
      const { buf } = await readBounded(r.res, MAX_SAVE_BYTES);
      if (cl != null && buf.length !== cl) throw new UmcError('INTEGRITY_CHECK_FAILED', `${buf.length} of ${cl} bytes`);
      const t = decideType(buf.subarray(0, 4096), r.headers['content-type'], '');
      if (t.trusted !== 'bytes' || !keptExt(t.mime)) throw new UmcError(t.kind === 'html' ? 'UNSUPPORTED_MEDIA' : 'NOT_KEPT');
      const { site, name } = fileName(hostOf(c.sourceUrl), c.sourceUrl, t.kind, t.mime);
      const dir = siteDir(site);
      const saved = writeExclusive(dir, name, buf);
      let cosmos = 'failed';
      try {
        const a = await addClip({ abs: path.join(dir, saved), grabRoot, pageUrl: c.pageUrl ? String(c.pageUrl).slice(0, 2048) : '', pageTitle });
        if (a && a.ok === true) cosmos = a.duplicate === true ? 'duplicate' : 'added';
        else if (a && a.status === 409) cosmos = 'no-folder';
        else log('collect: Cosmos did not add the file: ' + (a && a.status ? a.status : 'no answer'));
      } catch (e) { log('collect: addClip threw: ' + (e && e.code ? e.code : 'error')); }
      return { ok: true, name: saved, site, cosmos };
    } catch (e) {
      const p = toPublic(e);
      log('collect: save failed: ' + p.code);
      return { error: words(e) };
    } finally { saving = false; if (release) release(); }
  }

  return { scan, preview, save, _latest: () => latest };
}

// The page address the renderer may show: scheme, host and path, never a query string or a fragment (they can carry tokens).
function safePage(href) {
  try { const u = new URL(href); return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 300); } catch { return null; }
}

function init({ ipcMain, getWin, grabRoot, addClip, log = () => {} } = {}) {
  const api = create({ grabRoot, addClip, log });
  const gate = (fn) => async (event, arg) => {
    if (!fromMain(event, getWin)) return { error: NOT_HERE };
    const a = arg && typeof arg === 'object' ? arg : {};
    try { return await fn(a); } catch (e) { log('collect: handler threw: ' + (e && e.code ? e.code : 'error')); return { error: { code: 'FAILED', words: 'Collect could not do that.' } }; }
  };
  ipcMain.handle('hq:collect:scan', gate((a) => api.scan(a.url)));
  ipcMain.handle('hq:collect:preview', gate((a) => api.preview(a.id)));
  ipcMain.handle('hq:collect:save', gate((a) => api.save(a.id)));
  return api;
}

module.exports = { create, init, safePage, LIMITS: { ...LIMITS, saveBytes: MAX_SAVE_BYTES, previewBytes: MAX_PREVIEW_BYTES, perHour: PER_HOUR } };
