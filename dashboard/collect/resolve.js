'use strict';
// Collect — Look. One link in, one bounded answer out: the kind of link, what Collect does with it, and the files it
// found. A direct file link is sampled once (16 KB); a page is read once (robots.txt first, always), scanned without
// running scripts, and its first candidates are sampled within a time budget. Platform pages are not read.
// The result carries source URLs; dashboard/collect.js keeps them on the main side and sends the renderer ids only.
const crypto = require('node:crypto');
const { sample, fetchText, hostSlot } = require('./net');
const { decideType, imageDims, kindOfMime } = require('./sniff');
const { scanHtml, extOf } = require('./html-scan');
const { isAllowed } = require('./robots');
const { detect, capability, nextFor } = require('./sources');
const { UmcError, toPublic, fromStatus } = require('./errors');

const LIMITS = Object.freeze({
  pageBytes: 5 * 1024 * 1024, candidates: 200, probes: 24, probeBytes: 16384, probeBudgetMs: 12000, probeConcurrency: 4,
  robotsBytes: 256 * 1024,
});

const idOf = (sourceUrl, pageUrl) => crypto.createHash('sha256').update(`${sourceUrl}\n${pageUrl || ''}`).digest('hex').slice(0, 16);
const leafOf = (href) => { try { return extOf(new URL(href).pathname); } catch { return ''; } };

async function probe(url, ctx) {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* parseUrl in sample() refuses it */ }
  const release = await hostSlot(host, 2);   // at most two connections to one site at a time
  let r;
  try { r = await sample(url, { allowPrivate: ctx.allowPrivate, signal: ctx.signal, timeoutMs: ctx.timeoutMs, sampleBytes: LIMITS.probeBytes }); } finally { release(); }
  const type = decideType(r.bytes, r.headers['content-type'], leafOf(r.finalUrl));
  const dims = type.kind === 'image' ? imageDims(r.bytes) : null;
  return { finalUrl: r.finalUrl, hops: r.hops, size: r.size, type, dims };
}

function fromProbe(c, p) {
  c.probed = true;
  c.finalUrl = p.finalUrl;
  if (p.type.kind === 'html' || p.type.kind === 'manifest' || p.type.kind === 'other' || p.type.kind === 'document' || p.type.kind === 'archive') {
    c.problem = { code: 'UNSUPPORTED_MEDIA', words: p.type.kind === 'html' ? 'This link opens a web page, not a file.' : 'This link is not a picture or a video.' };
    return;
  }
  c.kind = p.type.kind; c.mime = p.type.mime; c.trusted = p.type.trusted; c.bytes = p.size;
  if (p.dims) { c.width = p.dims.width; c.height = p.dims.height; c.dimsFrom = 'header'; }
}

async function robotsAllows(pageUrl, ctx) {
  const u = new URL(pageUrl);
  try {
    const r = await fetchText(`${u.protocol}//${u.host}/robots.txt`, { allowPrivate: ctx.allowPrivate, signal: ctx.signal, timeoutMs: 8000, maxBytes: LIMITS.robotsBytes });
    if (r.status !== 200) return true;
    return isAllowed(r.text, u.pathname + u.search);
  } catch { return true; }   // an unreachable robots.txt is not a block
}

async function resolveDirect(detected, ctx, out) {
  const p = await probe(detected.url, ctx);
  if (p.type.kind === 'html') return { page: p.finalUrl };
  if (p.type.kind === 'manifest') throw new UmcError('UNSUPPORTED_MEDIA', 'stream manifest');
  const c = { sourceUrl: p.finalUrl, pageUrl: null, kind: 'unknown', via: ['direct'], quality: 'direct', width: null, height: null, mime: null, bytes: null, dimsFrom: null, title: '' };
  fromProbe(c, p);
  if (c.problem) throw new UmcError('UNSUPPORTED_MEDIA', p.type.mime);
  if (p.hops.length) out.warnings.push({ code: 'REDIRECTED', words: `Followed ${p.hops.length} redirect${p.hops.length === 1 ? '' : 's'}.` });
  return { candidates: [c] };
}

async function resolvePage(url, ctx, out) {
  if (!(await robotsAllows(url, ctx))) throw new UmcError('ROBOTS_OR_POLICY_BLOCK');
  const page = await fetchText(url, { allowPrivate: ctx.allowPrivate, signal: ctx.signal, timeoutMs: ctx.timeoutMs, maxBytes: LIMITS.pageBytes });
  if (page.status >= 400) throw fromStatus(page.status, page.headers);
  const ctKind = kindOfMime(page.contentType);
  if (ctKind === 'image' || ctKind === 'video' || ctKind === 'audio') return { file: page.finalUrl };
  if (ctKind !== 'html' && !/^text\/|^application\/(xhtml\+)?xml|^$/i.test(page.contentType)) throw new UmcError('UNSUPPORTED_MEDIA', String(page.contentType).split(';')[0]);
  if (page.truncated) out.warnings.push({ code: 'PARTIAL_RESULTS', words: 'The page is larger than 5 MB; only its first part was read.' });
  if (page.hops.length) out.warnings.push({ code: 'REDIRECTED', words: `Followed ${page.hops.length} redirect${page.hops.length === 1 ? '' : 's'}.` });
  const ex = scanHtml(page.text, page.finalUrl, { maxCandidates: LIMITS.candidates });
  if (ex.truncated) out.warnings.push({ code: 'PARTIAL_RESULTS', words: ex.dropped ? `Only the first ${LIMITS.candidates} files are listed; ${ex.dropped} more were not.` : 'The page was cut short while reading.' });
  out.page = page.finalUrl;
  out.title = ex.title;
  const candidates = ex.candidates.map((c) => ({
    sourceUrl: c.sourceUrl, pageUrl: page.finalUrl, kind: c.kind, via: c.via, quality: c.quality, title: c.title,
    width: c.width, height: c.height, dimsFrom: c.width || c.height ? 'page' : null, mime: c.mime || null, bytes: null,
  }));
  await probeSome(candidates.filter((c) => c.kind !== 'audio'), ctx);
  return { candidates };
}

// Sample the first candidates (16 KB each) within one time budget. A failure is written on the candidate, never thrown:
// a dead link is information, not a failed Look.
async function probeSome(list, ctx) {
  const limit = Math.min(list.length, LIMITS.probes);
  const deadline = Date.now() + (ctx.probeBudgetMs || LIMITS.probeBudgetMs);
  let i = 0;
  const worker = async () => {
    while (i < limit) {
      const c = list[i++];
      if (Date.now() > deadline || (ctx.signal && ctx.signal.aborted)) continue;
      try { fromProbe(c, await probe(c.sourceUrl, { ...ctx, timeoutMs: 8000 })); }
      catch (err) { c.probed = true; const e = toPublic(err); c.problem = { code: e.code, words: e.message }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIMITS.probeConcurrency, limit) }, worker));
}

// → { page, source, capability, title, candidates (internal, with sourceUrl), warnings, next, error }
async function look(input, ctx = {}) {
  const out = { page: null, source: null, capability: null, title: '', candidates: [], warnings: [], next: '', error: null };
  let detected;
  try { detected = detect(input, { allowPrivate: ctx.allowPrivate }); }
  catch (err) { out.error = toPublic(err); out.next = out.error.next; return out; }
  out.page = detected.url; out.source = detected.source; out.capability = capability(detected.source);
  try {
    let r;
    if (detected.source === 'direct') {
      r = await resolveDirect(detected, ctx, out);
      if (r.page) {
        out.warnings.push({ code: 'LINK_IS_PAGE', words: 'The link opened a web page, so the page was read.' });
        out.source = 'webpage'; out.capability = capability('webpage');
        r = await resolvePage(r.page, ctx, out);
      }
    } else if (detected.source === 'webpage') {
      r = await resolvePage(detected.url, ctx, out);
      if (r.file) {
        out.warnings.push({ code: 'PAGE_IS_FILE', words: 'The link is a file itself.' });
        out.source = 'direct'; out.capability = capability('direct');
        r = await resolveDirect({ ...detected, url: r.file }, ctx, out);
        if (r.page) throw new UmcError('UNSUPPORTED_MEDIA', 'inconsistent content type');
      }
    } else {
      throw new UmcError(out.capability.state === 'authorization-required' ? 'AUTHORIZATION_REQUIRED' : 'UNSUPPORTED_SOURCE', out.capability.label);
    }
    for (const c of r.candidates) c.id = idOf(c.sourceUrl, c.pageUrl);
    out.candidates = r.candidates;
    if (!r.candidates.length) out.error = toPublic(new UmcError('NO_MEDIA_FOUND'));
    out.next = out.error ? out.error.next : nextFor(out.source);
  } catch (err) {
    out.error = toPublic(err);
    out.next = (err && (err.code === 'AUTHORIZATION_REQUIRED' || err.code === 'UNSUPPORTED_SOURCE')) ? nextFor(out.source) : out.error.next;
  }
  return out;
}

module.exports = { look, probe, probeSome, robotsAllows, idOf, LIMITS };
