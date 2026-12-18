'use strict';
// Collect — the page half. A small, bounded HTML tag scanner with no dependency: it walks the markup once, never
// builds a DOM and never runs anything. It reads only what standard HTML exposes: <img> (src, srcset, data-src),
// <picture>/<video>/<audio> <source>, video posters, <a href> to a media file, <link rel=image_src|preload>,
// Open Graph / Twitter card metadata and JSON-LD Image/Video/AudioObject. Script bodies are skipped except
// application/ld+json, which is parsed as JSON (never evaluated).
const { MEDIA_EXTENSIONS } = require('./sniff');

const MAX_SRCSET_ENTRIES = 24;
const MAX_JSONLD_BYTES = 200000;
const MAX_TAGS = 200000;            // a hard stop for pathological pages: what was read so far is kept
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);

function extOf(pathname) {
  const last = String(pathname || '').split('/').pop() || '';
  const m = last.match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : '';
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});?/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k[0] === '#') {
      const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
    }
    return Object.prototype.hasOwnProperty.call(NAMED, k) ? NAMED[k] : m;
  });
}

const isNameChar = (c) => !(c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '/' || c === '>' || c === '"' || c === "'" || c === '=' || c === '<');
const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';

// Walk the markup. onOpen(name, attrs) for each start tag, onRaw(name, attrs, text) for raw-text elements (their
// body is never scanned as markup), onClose(name) for end tags. Linear in the input; returns false when cut off.
function walk(html, onOpen, onRaw, onClose) {
  const s = String(html || '');
  const n = s.length;
  let i = 0, tags = 0;
  while (i < n) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (++tags > MAX_TAGS) return false;
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    const c1 = s[lt + 1];
    if (c1 === '!' || c1 === '?') { const e = s.indexOf('>', lt + 2); i = e < 0 ? n : e + 1; continue; }
    const closing = c1 === '/';
    let j = lt + (closing ? 2 : 1);
    if (!/[a-zA-Z]/.test(s[j] || '')) { i = lt + 1; continue; }
    const ns = j;
    while (j < n && isNameChar(s[j])) j++;
    const name = s.slice(ns, j).toLowerCase();
    if (closing) { const e = s.indexOf('>', j); i = e < 0 ? n : e + 1; onClose(name); continue; }
    const attrs = {};
    while (j < n) {
      while (j < n && (isSpace(s[j]) || s[j] === '/')) j++;
      if (j >= n || s[j] === '>') break;
      const as = j;
      while (j < n && isNameChar(s[j])) j++;
      if (j === as) { j++; continue; }   // a stray quote or '=': skip one char
      const an = s.slice(as, j).toLowerCase();
      while (j < n && isSpace(s[j])) j++;
      let val = '';
      if (s[j] === '=') {
        j++;
        while (j < n && isSpace(s[j])) j++;
        const q = s[j];
        if (q === '"' || q === "'") { const e = s.indexOf(q, j + 1); val = s.slice(j + 1, e < 0 ? n : e); j = e < 0 ? n : e + 1; }
        else { const vs = j; while (j < n && !isSpace(s[j]) && s[j] !== '>') j++; val = s.slice(vs, j); }
      }
      if (!(an in attrs)) attrs[an] = decodeEntities(val);
    }
    i = j + 1;
    if (RAW_TEXT.has(name)) {
      const end = s.toLowerCase().indexOf('</' + name, i);   // lowercased once per raw element; bounded by MAX_TAGS
      const stop = end < 0 ? n : end;
      onRaw(name, attrs, s.slice(i, stop));
      const gt = end < 0 ? -1 : s.indexOf('>', end);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    onOpen(name, attrs);
  }
  return true;
}

function toInt(v) { const x = parseInt(String(v == null ? '' : v), 10); return Number.isFinite(x) && x > 0 ? x : null; }
function guessKind(ext) {
  if (!ext) return null;
  if (/^(jpe?g|png|gif|webp|bmp|tiff?|avif|heic|heif|svg)$/.test(ext)) return 'image';
  if (/^(mp3|m4a|aac|ogg|oga|opus|flac|wav|weba)$/.test(ext)) return 'audio';
  if (MEDIA_EXTENSIONS.has(ext)) return 'video';
  return null;
}
function isTrackingPixel(a) {
  const w = toInt(a.width), h = toInt(a.height);
  return (w === 1 && h === 1) || (/\b(pixel|beacon|tracking)\b/i.test(a.src || '') && (w === 1 || h === 1));
}

// srcset: "a.jpg 320w, b.jpg 640w" or "a.jpg 1x, b.jpg 2x". The largest width (w) or density (x) wins.
function bestFromSrcset(srcset) {
  if (!srcset) return null;
  const entries = String(srcset).split(',').slice(0, MAX_SRCSET_ENTRIES).map((x) => x.trim()).filter(Boolean);
  let best = null;
  for (const e of entries) {
    const parts = e.split(/\s+/);
    const d = parts[1] || '';
    const w = /w$/.test(d) ? parseInt(d, 10) : null;
    const x = /x$/.test(d) ? parseFloat(d) : null;
    const score = w != null ? w : x != null ? x * 1000 : 0;
    if (!best || score > best.score) best = { url: parts[0], w: Number.isFinite(w) ? w : null, score };
  }
  if (best) best.multi = entries.length > 1;
  return best;
}

function scanHtml(html, pageUrl, opts) {
  const maxCandidates = (opts && opts.maxCandidates) || 200;
  const out = [];
  const seen = new Map();
  const ctxStack = [];     // open <picture>/<video>/<audio>, for <source>
  let title = '', baseHref = null, truncated = false, dropped = 0, lastOg = null;

  const abs = (href) => {
    const h = String(href || '').trim();
    if (!h || /^(data|javascript|blob|file|about|mailto|tel|ftp):/i.test(h)) return null;
    try {
      const u = new URL(h, baseHref || pageUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      u.hash = '';
      return u.href;
    } catch { return null; }
  };
  const add = (href, c) => {
    const u = abs(href);
    if (!u) return null;
    const at = seen.get(u);
    if (at != null) {
      const e = out[at];
      if (!e.width && toInt(c.width)) e.width = toInt(c.width);
      if (!e.height && toInt(c.height)) e.height = toInt(c.height);
      if (e.quality === 'thumbnail' && c.quality && c.quality !== 'thumbnail') e.quality = c.quality;
      if (!e.title && c.title) e.title = String(c.title).slice(0, 200);
      if (c.via && !e.via.includes(c.via)) e.via.push(c.via);
      return e;
    }
    if (out.length >= maxCandidates) { truncated = true; dropped++; return null; }
    const ext = extOf(new URL(u).pathname);
    const row = {
      sourceUrl: u, kind: c.kind || guessKind(ext) || 'unknown', via: [c.via || 'html'],
      width: toInt(c.width), height: toInt(c.height), mime: c.mime || null,
      title: String(c.title || '').slice(0, 200), quality: c.quality || 'unknown', extHint: ext || '',
    };
    out.push(row);
    seen.set(u, out.length - 1);
    return row;
  };

  const onMeta = (a) => {
    const key = String(a.property || a.name || '').toLowerCase();
    const v = a.content;
    if (!key || !v) return;
    if (key === 'og:image' || key === 'og:image:url' || key === 'og:image:secure_url') lastOg = add(v, { kind: 'image', via: 'og:image', quality: 'metadata' });
    else if (key === 'og:video' || key === 'og:video:url' || key === 'og:video:secure_url') add(v, { kind: 'video', via: 'og:video', quality: 'metadata' });
    else if (key === 'og:audio' || key === 'og:audio:url' || key === 'og:audio:secure_url') add(v, { kind: 'audio', via: 'og:audio', quality: 'metadata' });
    else if (key === 'twitter:image' || key === 'twitter:image:src') add(v, { kind: 'image', via: 'twitter:image', quality: 'metadata' });
    else if (key === 'twitter:player:stream') add(v, { kind: 'video', via: 'twitter:player:stream', quality: 'metadata' });
    else if ((key === 'og:image:width' || key === 'og:image:height') && lastOg) {
      const x = toInt(v);
      if (x) { if (key.endsWith('width')) lastOg.width = lastOg.width || x; else lastOg.height = lastOg.height || x; }
    }
  };

  const onJsonLd = (text) => {
    let data;
    try { data = JSON.parse(text); } catch { return; }
    const str = (v) => (Array.isArray(v) ? v[0] : v);
    const num = (v) => { if (v == null) return null; if (typeof v === 'number') return v; if (typeof v === 'string') return toInt(v); if (typeof v === 'object' && v.value != null) return toInt(v.value); return null; };
    const visit = (node, depth) => {
      if (!node || depth > 8 || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach((x) => visit(x, depth + 1)); return; }
      const t = String(node['@type'] || '').toLowerCase();
      const name = typeof node.name === 'string' ? node.name : (typeof node.caption === 'string' ? node.caption : '');
      const dims = { width: num(node.width), height: num(node.height) };
      if (t.includes('imageobject')) {
        add(str(node.contentUrl || node.url), { kind: 'image', via: 'json-ld:ImageObject', quality: 'metadata', title: name, ...dims });
        if (node.thumbnailUrl) add(str(node.thumbnailUrl), { kind: 'image', via: 'json-ld:thumbnail', quality: 'thumbnail' });
      } else if (t.includes('videoobject')) {
        add(str(node.contentUrl), { kind: 'video', via: 'json-ld:VideoObject', quality: 'metadata', title: name, ...dims });
        if (node.thumbnailUrl) add(str(node.thumbnailUrl), { kind: 'image', via: 'json-ld:thumbnail', quality: 'thumbnail' });
      } else if (t.includes('audioobject')) {
        add(str(node.contentUrl), { kind: 'audio', via: 'json-ld:AudioObject', quality: 'metadata', title: name });
      }
      if (node.image) {
        const imgs = Array.isArray(node.image) ? node.image : [node.image];
        for (const im of imgs) { if (typeof im === 'string') add(im, { kind: 'image', via: 'json-ld:image', quality: 'metadata' }); else visit(im, depth + 1); }
      }
      for (const k of ['@graph', 'mainEntity', 'associatedMedia', 'video', 'audio', 'hasPart', 'itemListElement', 'item']) if (node[k]) visit(node[k], depth + 1);
    };
    visit(data, 0);
  };

  const complete = walk(html,
    (name, a) => {
      if (name === 'picture' || name === 'video' || name === 'audio') ctxStack.push(name);
      if (name === 'base' && a.href && !baseHref) { try { baseHref = new URL(a.href, pageUrl).href; } catch { /* ignore */ } }
      else if (name === 'meta') onMeta(a);
      else if (name === 'link') {
        const rel = String(a.rel || '');
        if (/(^|\s)image_src(\s|$)/i.test(rel)) add(a.href, { kind: 'image', via: 'link:image_src' });
        else if (/(^|\s)preload(\s|$)/i.test(rel) && (a.as === 'image' || a.as === 'video' || a.as === 'audio')) add(a.href, { kind: a.as, via: 'link:preload' });
      } else if (name === 'img') {
        if (isTrackingPixel(a)) return;
        const best = bestFromSrcset(a.srcset);
        if (best) add(best.url, { kind: 'image', via: 'img:srcset', width: best.w || a.width, title: a.alt, quality: best.multi ? 'largest-variant' : 'unknown' });
        add(a.src, { kind: 'image', via: 'img', width: a.width, height: a.height, title: a.alt, quality: best ? 'variant' : 'unknown' });
        if (a['data-src']) add(a['data-src'], { kind: 'image', via: 'img:data-src', title: a.alt });
      } else if (name === 'source') {
        const parent = ctxStack[ctxStack.length - 1] || '';
        const kind = parent === 'picture' ? 'image' : parent === 'video' ? 'video' : parent === 'audio' ? 'audio' : null;
        if (!kind) return;
        if (kind === 'image') { const best = bestFromSrcset(a.srcset); if (best) add(best.url, { kind, via: 'picture:source', width: best.w, quality: best.multi ? 'largest-variant' : 'unknown', mime: a.type }); }
        else add(a.src, { kind, via: `${parent}:source`, mime: a.type });
      } else if (name === 'video') {
        add(a.src, { kind: 'video', via: 'video', width: a.width, height: a.height });
        add(a.poster, { kind: 'image', via: 'video:poster', quality: 'thumbnail' });
      } else if (name === 'audio') add(a.src, { kind: 'audio', via: 'audio' });
      else if (name === 'a' && a.href) {
        const u = abs(a.href);
        if (u && MEDIA_EXTENSIONS.has(extOf(new URL(u).pathname))) add(u, { via: 'a:href' });
      }
    },
    (name, a, text) => {
      if (name === 'title' && !title) title = decodeEntities(text).replace(/\s+/g, ' ').trim().slice(0, 300);
      else if (name === 'script' && /ld\+json/i.test(a.type || '') && text.length <= MAX_JSONLD_BYTES) onJsonLd(text);
    },
    (name) => {
      if (name === 'picture' || name === 'video' || name === 'audio') {
        const at = ctxStack.lastIndexOf(name);
        if (at >= 0) ctxStack.length = at;
      }
    });

  return { title, candidates: out, truncated: truncated || !complete, dropped };
}

module.exports = { scanHtml, bestFromSrcset, extOf, decodeEntities };
