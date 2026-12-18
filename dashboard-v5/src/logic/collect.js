// Cosmos › Collect, renderer side (plan docs/superpowers/plans/2026-12-18-collect-view.md). Main owns every request and every file
// (dashboard/collect.js -> hq:collect:scan|preview|save); this mixin keeps the link the owner is typing, asks main to Look, asks for the
// previews main marked previewable (one at a time), and forwards ONE Save per click. It never sees a source address: rows carry ids.
// Component.prototype mixin (src/app.js): same `this` as the class methods.
//
// State (component state `clc`): { url, busy, result: null | clean answer, error, previews: { id: dataUrl }, saving: id|null,
// saved: { id: { name, site, cosmos } }, failed: { id: words } }.
// Usage marks (dashboard/use-log.js): 'collect' open once per arrival; 'collect-save' act only for a Save main reports as ok.
import { clcClean, urlInfo, cosmosWords, CLC_OFF, CLC_MAX_URL } from './collect-view.mjs';
import { FX } from './shared.js';

export const CLC_SURFACE = 'collect';
export const CLC_SAVE_SURFACE = 'collect-save';
const PREVIEWS_MAX = 12;
const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
const errWords = (r, fallback) => {
  const e = r && r.error;
  if (typeof e === 'string') return str(e, 200) || fallback;
  if (e && typeof e === 'object' && typeof e.words === 'string') return str(e.words, 300) || fallback;
  return fallback;
};

export const collectLogic = {
  clcOn() { const S = this.state || {}; return S.tab === 'cosmos' && !S.route && !!S.sub && S.sub.cosmos === 'collect'; },
  clcCan() { return !!(this.hq && this.hq.collect && typeof this.hq.collect.scan === 'function') && (typeof this.ps !== 'function' || this.ps() !== 'nobridge'); },
  _clcSet(patch) { this.setState((s) => ({ clc: Object.assign({}, s.clc, typeof patch === 'function' ? patch(s.clc || {}) : patch) })); },
  _clcMark(surface, action) { try { if (typeof this.useMark === 'function') this.useMark(surface, action); } catch { /* a mark never blocks the view */ } },

  // arriving on Cosmos › Collect: one 'collect' open mark. Nothing is read: Collect asks the network only when the owner presses Look.
  clcArrive() { if (this.clcOn()) this._clcMark(CLC_SURFACE, 'open'); return null; },

  clcDraft(e) { this._clcSet({ url: str(e && e.target ? e.target.value : '', CLC_MAX_URL + 1) }); },
  clcKey(e) {
    if (!e) return;
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); this.clcLook(e.target && typeof e.target.value === 'string' ? e.target.value : undefined); }
  },

  // One Look at a time. A later Look replaces the list (main keeps only the latest Look's ids, so older rows could not be saved anyway).
  async clcLook(text) {
    const url = (typeof text === 'string' ? text : str(((this.state || {}).clc || {}).url, CLC_MAX_URL + 1)).trim();
    const info = urlInfo(url);
    if (info.empty) return null;
    if (!this.clcCan()) { this.toast('error', CLC_OFF); return null; }
    if (info.long) { this.toast('error', 'That link is too long'); return null; }
    if (this._clcBusy) return null;
    this._clcBusy = true;
    this._clcSeq = (this._clcSeq || 0) + 1;
    const seq = this._clcSeq;
    this._clcSet({ url, busy: true, error: '' });
    let r;
    try { r = await this.hq.collect.scan(url); } catch { r = { error: 'Collect could not do that.' }; }
    this._clcBusy = false;
    if (seq !== this._clcSeq) return null;
    const clean = clcClean(r);
    this._clcSet({ busy: false, result: clean, error: '', previews: {}, saving: null, saved: {}, failed: {} });
    this.clcPreviews(seq, clean.rows.filter((x) => x.previewable).slice(0, PREVIEWS_MAX).map((x) => x.id));
    return clean;
  },

  // Previews, one at a time, only for ids main marked previewable; a newer Look stops the old run.
  async clcPreviews(seq, ids) {
    if (!this.hq || !this.hq.collect || typeof this.hq.collect.preview !== 'function') return;
    for (const id of ids) {
      if (seq !== this._clcSeq || !this.clcOn()) return;
      let r;
      try { r = await this.hq.collect.preview(id); } catch { r = null; }
      if (seq !== this._clcSeq) return;
      const d = r && typeof r.dataUrl === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,/.test(r.dataUrl) ? r.dataUrl : '';
      if (d) this._clcSet((c) => ({ previews: Object.assign({}, c.previews, { [id]: d }) }));
    }
  },

  // One Save per click, one at a time. The act mark is sent only after main says the file is on disk.
  async clcSave(id) {
    const C = (this.state || {}).clc || {};
    if (typeof id !== 'string' || !C.result || !C.result.rows.some((x) => x.id === id)) return false;
    if (!this.clcCan() || typeof this.hq.collect.save !== 'function') { this.toast('error', CLC_OFF); return false; }
    if (this._clcSaving) return false;
    this._clcSaving = true;
    const seq = this._clcSeq;
    this._clcSet({ saving: id });
    try {
      let r;
      try { r = await this.hq.collect.save(id); } catch { r = null; }
      if (seq !== this._clcSeq) return false;
      if (r && r.ok === true && typeof r.name === 'string') {
        this._clcMark(CLC_SAVE_SURFACE, 'act');
        const saved = { name: str(r.name, 200), site: str(r.site, 80), cosmos: str(r.cosmos, 20) };
        this._clcSet((c) => ({ saved: Object.assign({}, c.saved, { [id]: saved }), failed: Object.assign({}, c.failed, { [id]: '' }) }));
        this.toast('success', 'Saved ' + saved.name + ' · ' + cosmosWords(saved.cosmos));
        try { FX().sfx('done'); } catch { /* no sound */ }
        if (saved.cosmos === 'added' && this.store && typeof this.store.refreshCosmos === 'function') { try { this.store.refreshCosmos(false); } catch { /* the Feed reads on its next arrival */ } }
        return true;
      }
      const w = errWords(r, 'Not saved');
      this._clcSet((c) => ({ failed: Object.assign({}, c.failed, { [id]: w }) }));
      this.toast('error', 'Not saved · ' + w);
      try { FX().sfx('error'); } catch { /* no sound */ }
      return false;
    } finally { this._clcSaving = false; this._clcSet({ saving: null }); }
  },

  clcToFeed() { if (typeof this.setSub === 'function') this.setSub('feed'); },
};
