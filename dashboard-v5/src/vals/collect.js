// Cosmos › Collect render values. EVERY value rides under ONE top-level key, clcv (renderVals stays one key higher). The answer arrives
// cleaned (logic/collect.js -> logic/collect-view.mjs); this module only shapes it for tpl/collect.tpl.js and binds the handlers.
// clcv.feedOn is the Feed's own condition (tpl/cosmos.tpl.js): the Feed shows on Cosmos unless the Collect sub-view is open.
//
// renderVals runs every surface on every machine push, so off Cosmos this returns a frozen constant. The key set of clcv is the same in
// every state, so the template never meets an undefined. Honest states: no bridge - nothing looked at yet - looking - an answer with rows -
// an answer with an error (and what to do next).
import { CLC_OFF, CLC_NOTE, sizeText, dimsText, qualityText, stateWords, cosmosWords, skippedText, urlInfo, countText } from '../logic/collect-view.mjs';

const BLANK = Object.freeze({
  on: false, feedOn: false, offline: false, offlineText: '', note: CLC_NOTE,
  url: '', onUrl: null, onKey: null, look: null, canLook: false, canType: false, lookLabel: 'Look', busy: false, idle: false, idleText: '',
  hasResult: false, page: '', hasTitle: false, title: '', capLabel: '', capWords: '', capState: '', next: '', hasNext: false,
  hasError: false, errorText: '', hasWarnings: false, warnings: [], hasSkipped: false, skippedText: '', hasRows: false, rows: [], countText: '',
  toFeed: null,
});
const OFF_V = Object.freeze({ clcv: BLANK });
const FEED_V = Object.freeze({ clcv: Object.freeze({ ...BLANK, feedOn: true }) });

export function collectVals(ctx) {
  const S = (ctx && ctx.S) || this.state || {};
  const cosmosShown = ctx && ctx.v ? !!ctx.v.cosmos : S.tab === 'cosmos' && !S.route;
  if (!cosmosShown) return OFF_V;
  if (!(S.sub && S.sub.cosmos === 'collect')) return FEED_V;
  const can = typeof this.clcCan === 'function' ? this.clcCan() : false;
  const C = S.clc || {};
  const url = typeof C.url === 'string' ? C.url : '';
  const busy = !!C.busy;
  const info = urlInfo(url);
  const base = {
    ...BLANK, on: true, url, busy, canType: can && !busy, canLook: can && !busy && !info.empty && !info.long, lookLabel: busy ? 'Looking…' : 'Look',
    onUrl: (e) => this.clcDraft(e), onKey: (e) => this.clcKey(e), look: () => this.clcLook(), toFeed: () => this.clcToFeed(),
  };
  if (!can) return { clcv: { ...base, offline: true, offlineText: CLC_OFF + ' — links are read by the app, not this window.' } };
  const R = C.result;
  if (!R) return { clcv: { ...base, idle: !busy, idleText: 'Paste a link to a public page or to a picture or video file, then Look.' } };

  const previews = C.previews || {}, saved = C.saved || {}, failed = C.failed || {};
  const saving = typeof C.saving === 'string' ? C.saving : null;
  const rows = R.rows.map((r) => {
    const s = saved[r.id] || null, f = typeof failed[r.id] === 'string' ? failed[r.id] : '';
    const preview = typeof previews[r.id] === 'string' ? previews[r.id] : '';
    const dims = dimsText(r.width, r.height, r.dimsFrom);
    const facts = [r.kind === 'video' ? 'video' : 'picture', r.mime ? r.mime.replace(/^(image|video)\//, '').toUpperCase() : '', sizeText(r.bytes), dims].filter(Boolean).join(' · ');
    return {
      key: r.id, id: r.id, name: r.name, where: 'grabs/' + r.site + '/', facts, quality: qualityText(r.quality), hasQuality: !!qualityText(r.quality),
      via: r.via, hasPreview: !!preview, preview, noPreview: !preview, noPreviewText: r.kind === 'video' ? 'video' : r.previewable ? '…' : 'no preview',
      hasProblem: !!r.problem, problemText: r.problem ? r.problem.words : '',
      canSave: !r.problem && !saving && !s, saving: saving === r.id, saveLabel: saving === r.id ? 'Saving…' : s ? 'Saved' : 'Save',
      save: () => this.clcSave(r.id), saved: !!s, savedText: s ? 'Saved as ' + s.name + ' · ' + cosmosWords(s.cosmos) : '',
      failed: !!f, failedText: f,
    };
  });
  const cap = R.cap;
  return {
    clcv: {
      ...base, hasResult: true, page: R.page, hasTitle: !!R.title, title: R.title,
      capLabel: cap ? cap.label : '', capWords: stateWords(cap), capState: cap ? cap.state : '', next: R.next, hasNext: !!R.next,
      hasError: !!R.error, errorText: R.error ? R.error.words : '',
      hasWarnings: R.warnings.length > 0, warnings: R.warnings.map((w, i) => ({ key: i + '|' + w, text: w })),
      hasSkipped: !!skippedText(R.skipped), skippedText: skippedText(R.skipped),
      hasRows: rows.length > 0, rows, countText: countText(R.rows),
    },
  };
}
