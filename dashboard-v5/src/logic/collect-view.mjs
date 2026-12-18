// Cosmos › Collect, the pure half of the renderer side: clean main's answer (dashboard/collect.js -> hq:collect:scan) into a fixed shape
// and turn its numbers into words. No DOM, no window, no IPC. Main decides everything that matters (what was found, what may be
// previewed, what a Save did); this module never invents a size, a dimension or a quality it was not given.
export const CLC_OFF = 'Collect needs the app';
export const CLC_NOTE = 'Look reads one page once, without its scripts, and only public addresses. Save puts ONE file in Downloads/WorkspaceHQ/grabs/<site>/, the Bridge’s own folder, and the Feed picks it up. Instagram, Facebook, TikTok, X and YouTube pages are not read here.';
export const CLC_MAX_URL = 2048;
const ID = /^[0-9a-f]{16}$/;
const STATES = new Set(['supported', 'limited', 'authorization-required', 'unavailable']);
const QUALITY = Object.freeze({
  direct: 'the file itself', 'largest-variant': 'largest size the page offers', variant: 'one of the page’s sizes',
  metadata: 'from the page’s share card', thumbnail: 'a thumbnail', unknown: '',
});
const STATE_WORDS = Object.freeze({
  supported: 'Read here', limited: 'Read here, with limits', 'authorization-required': 'Needs its official API (not connected)', unavailable: 'Not read here',
});
const COSMOS_WORDS = Object.freeze({
  added: 'in the Feed after the next index', duplicate: 'already in the Feed', 'no-folder': 'saved; Cosmos has no library folder yet', failed: 'saved; Cosmos could not add it',
});

const str = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
const num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : null);
const words = (e) => {
  if (!e) return null;
  if (typeof e === 'string') return { code: 'ERROR', words: str(e, 300) || 'Collect could not do that.' };
  if (typeof e === 'object') return { code: str(e.code, 40) || 'ERROR', words: str(e.words, 300) || 'Collect could not do that.' };
  return null;
};

function cleanCandidate(c) {
  if (!c || typeof c !== 'object' || !ID.test(c.id) || (c.kind !== 'image' && c.kind !== 'video')) return null;
  return {
    id: c.id, kind: c.kind, site: str(c.site, 80) || 'unknown-host', name: str(c.name, 200) || (c.kind === 'video' ? 'video' : 'image'),
    mime: str(c.mime, 80), width: num(c.width), height: num(c.height), bytes: num(c.bytes),
    quality: Object.prototype.hasOwnProperty.call(QUALITY, c.quality) ? c.quality : 'unknown', via: str(c.via, 120),
    dimsFrom: c.dimsFrom === 'header' || c.dimsFrom === 'page' ? c.dimsFrom : null, previewable: c.previewable === true, problem: words(c.problem),
  };
}

// main's scan answer -> { page, source, cap, title, rows, skipped, warnings, next, error }; anything malformed becomes an error
export function clcClean(r) {
  if (!r || typeof r !== 'object') return { rows: [], skipped: { audio: 0, other: 0 }, warnings: [], error: words('Collect could not do that.'), page: '', title: '', next: '', cap: null };
  const cap = r.capability && typeof r.capability === 'object' && STATES.has(r.capability.state)
    ? { id: str(r.capability.id, 40), label: str(r.capability.label, 60), state: r.capability.state } : null;
  const rows = Array.isArray(r.candidates) ? r.candidates.slice(0, 200).map(cleanCandidate).filter(Boolean) : [];
  const sk = r.skipped && typeof r.skipped === 'object' ? r.skipped : {};
  return {
    page: str(r.page, 300), source: str(r.source, 40), cap, title: str(r.title, 300), rows,
    skipped: { audio: num(sk.audio) || 0, other: num(sk.other) || 0 },
    warnings: Array.isArray(r.warnings) ? r.warnings.slice(0, 6).map((w) => str(w && w.words, 200)).filter(Boolean) : [],
    next: str(r.next, 300), error: words(r.error),
  };
}

export function sizeText(bytes) {
  if (bytes == null) return 'size not told';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// "1200 × 630 px (from the file)" / "… (as the page says)" / "" — never a guess
export function dimsText(w, h, from) {
  if (!w && !h) return '';
  const d = w && h ? `${w} × ${h} px` : w ? `${w} px wide` : `${h} px tall`;
  return from === 'header' ? `${d} (from the file)` : from === 'page' ? `${d} (as the page says)` : d;
}

export const qualityText = (q) => QUALITY[q] || '';
export const stateWords = (cap) => (cap && STATE_WORDS[cap.state]) || '';
export const cosmosWords = (c) => COSMOS_WORDS[c] || COSMOS_WORDS.failed;

export function skippedText(sk) {
  const parts = [];
  if (sk && sk.audio) parts.push(sk.audio + (sk.audio === 1 ? ' sound file' : ' sound files'));
  if (sk && sk.other) parts.push(sk.other + (sk.other === 1 ? ' other link' : ' other links'));
  return parts.length ? 'Not listed: ' + parts.join(' and ') + ' (Cosmos keeps pictures and videos only).' : '';
}

export function urlInfo(text) {
  const t = typeof text === 'string' ? text.trim() : '';
  return { empty: t === '', long: t.length > CLC_MAX_URL, looksWeb: /^https?:\/\/\S+$/i.test(t) };
}

export function countText(rows) {
  const n = rows.length;
  if (!n) return '';
  const img = rows.filter((r) => r.kind === 'image').length, vid = n - img;
  const parts = [];
  if (img) parts.push(img + (img === 1 ? ' picture' : ' pictures'));
  if (vid) parts.push(vid + (vid === 1 ? ' video' : ' videos'));
  return parts.join(' · ');
}
