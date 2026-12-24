// Cosmos › Collect: the template (tpl/collect.tpl.js) against its vals (vals/collect.js) and the mixin (logic/collect.js).
// Every {{ binding }} resolves against a fully-populated clcv, every handler is a function, the key set is the same in every state,
// and the mixin does what main's contract says: ids only, previews only for rows main marked, one Save at a time, the act mark only
// after main's ok. Plain Node, no DOM (the render itself is the cdp scenarios tools/cdp-collect.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import collectTpl from '../tpl/collect.tpl.js';
import { resolve } from '../dc/runtime.js';
import { collectVals } from '../vals/collect.js';
import { collectLogic } from './collect.js';
import { clcClean } from './collect-view.mjs';

globalThis.window = globalThis.window || { HQFx: { sfx() {} } };

const A = 'aaaaaaaaaaaaaaaa', B = 'bbbbbbbbbbbbbbbb', C = 'cccccccccccccccc';
const ANSWER = {
  page: 'https://p.example/post', source: 'webpage', capability: { id: 'webpage', label: 'Public web page', state: 'limited' }, title: 'A post',
  candidates: [
    { id: A, kind: 'image', site: 'cdn.example', name: 'a.png', mime: 'image/png', width: 512, height: 384, bytes: 2048, quality: 'largest-variant', via: 'img:srcset', dimsFrom: 'header', previewable: true, problem: null },
    { id: B, kind: 'video', site: 'cdn.example', name: 'clip.mp4', mime: 'video/mp4', width: null, height: null, bytes: 4096, quality: 'metadata', via: 'og:video', dimsFrom: null, previewable: false, problem: null },
    { id: C, kind: 'image', site: 'cdn.example', name: 'pic', mime: 'image/avif', width: null, height: null, bytes: null, quality: 'unknown', via: 'img', dimsFrom: null, previewable: false, problem: { code: 'NOT_KEPT', words: 'Cosmos keeps pictures and videos only.' } },
  ],
  skipped: { audio: 1, other: 0 }, warnings: [{ code: 'REDIRECTED', words: 'Followed 1 redirect.' }], next: 'Look reads this one page only.', error: { code: 'X', words: 'An example error.' },
};

function self(state, hq) {
  const marks = [], toasts = [];
  const o = Object.assign(Object.create(collectLogic), {
    state: { tab: 'cosmos', route: null, sub: { cosmos: 'collect' }, ...state }, hq, ps: () => 'ok', marks, toasts,
    useMark: (s, a) => marks.push([s, a]), toast: (k, t) => toasts.push([k, t]), setSub: (s) => { o.state.sub = { cosmos: s }; },
    setState(fn) { const patch = typeof fn === 'function' ? fn(this.state) : fn; this.state = { ...this.state, ...patch }; },
  });
  return o;
}
const HQ = () => ({ collect: { scan: async () => ANSWER, preview: async () => ({ dataUrl: 'data:image/png;base64,AAAA' }), save: async () => ({ ok: true, name: 'a.png', site: 'cdn.example', cosmos: 'added' }) } });
const ctxOf = (S) => ({ S, v: { cosmos: S.tab === 'cosmos' && !S.route } });
const ON = (() => {
  const s = self({ clc: { url: 'https://p.example/post', result: clcClean(ANSWER), previews: { [A]: 'data:image/png;base64,AAAA' }, saved: { [B]: { name: 'clip.mp4', site: 'cdn.example', cosmos: 'added' } }, failed: { [C]: 'Not saved' } } }, HQ());
  return collectVals.call(s, ctxOf(s.state));
})();

const bindings = (t) => [...t.matchAll(/\{\{([\s\S]+?)\}\}/g)].map((m) => m[1].trim());
const loops = (t) => [...t.matchAll(/<sc-for\b[^>]*?\blist="\{\{\s*([^}]+?)\s*\}\}"[^>]*?\bas="([^"]+)"/g)].map((m) => ({ list: m[1], as: m[2] }));
const scope = () => {
  const sc = { ...ON };
  for (const l of loops(collectTpl)) { const list = resolve(ON, l.list); assert.ok(Array.isArray(list) && list.length, l.list + ' has an item'); sc[l.as] = list[0]; }
  return sc;
};

test('every binding reads clcv (or a loop item) and resolves against the populated vals', () => {
  const vars = new Set(loops(collectTpl).map((l) => l.as));
  for (const b of bindings(collectTpl)) {
    if (/^(true|false)$/.test(b)) continue;
    const root = b.replace(/^!+/, '').match(/^[A-Za-z_$][\w$]*/)[0];
    assert.ok(root === 'clcv' || vars.has(root), '{{ ' + b + ' }} reads ' + root);
  }
  const sc = scope();
  assert.deepEqual(bindings(collectTpl).filter((b) => resolve(sc, b) === undefined), []);
});

test('every event attribute is a function; buttons have a type; no remote address, no window., no fetch', () => {
  const sc = scope();
  const attrs = [...collectTpl.replace(/<!--[\s\S]*?-->/g, '').matchAll(/\s(on[A-Z]\w*)="\{\{\s*([^}]+?)\s*\}\}"/g)];
  assert.ok(attrs.length >= 5);
  for (const m of attrs) assert.equal(typeof resolve(sc, m[2]), 'function', m[1] + '="{{ ' + m[2] + ' }}"');
  for (const m of collectTpl.matchAll(/<button\b[^>]*>/g)) assert.match(m[0], /type="button"/);
  assert.ok(!/src="https?:/.test(collectTpl) && !/window\.|fetch\(/.test(collectTpl.replace(/^\/\/.*$/gm, '')));
});

test('one key, the same key set in every state; the Feed condition follows the sub-view', () => {
  const keysOf = (o) => Object.keys(o).sort().join(',');
  const want = keysOf(ON.clcv);
  for (const st of [{ tab: 'home' }, { tab: 'cosmos', sub: { cosmos: 'feed' } }, { tab: 'cosmos', sub: { cosmos: 'collect' } }, { tab: 'cosmos', sub: { cosmos: 'collect' }, clc: { busy: true, url: 'x' } }]) {
    const s = self(st, HQ());
    const out = collectVals.call(s, ctxOf(s.state));
    assert.deepEqual(Object.keys(out), ['clcv']);
    assert.equal(keysOf(out.clcv), want, JSON.stringify(st));
  }
  const feed = self({ sub: { cosmos: 'feed' } }, HQ());
  assert.equal(collectVals.call(feed, ctxOf(feed.state)).clcv.feedOn, true);
  assert.equal(ON.clcv.feedOn, false);
  const off = self({}, {});
  assert.equal(collectVals.call(off, ctxOf(off.state)).clcv.offline, true);
});

test('rows say what main said, never more: a problem row cannot be saved, a saved row says where it went', () => {
  const [a, b, c] = ON.clcv.rows;
  assert.equal(a.hasPreview, true); assert.equal(a.canSave, true); assert.match(a.facts, /512 × 384 px \(from the file\)/);
  assert.equal(b.saved, true); assert.equal(b.canSave, false); assert.match(b.savedText, /clip\.mp4 · in the Feed/);
  assert.equal(c.hasProblem, true); assert.equal(c.canSave, false); assert.match(c.facts, /size not told/);
  assert.equal(ON.clcv.skippedText, 'Not listed: 1 sound file (Cosmos keeps pictures and videos only).');
});

test('mixin: Look asks main once, previews only the rows main marked, Save marks act only after main says ok', async () => {
  const calls = [];
  const hq = { collect: {
    scan: async (u) => { calls.push(['scan', u]); return { ...ANSWER, error: null }; },
    preview: async (id) => { calls.push(['preview', id]); return { dataUrl: 'data:image/png;base64,AAAA' }; },
    save: async (id) => { calls.push(['save', id]); return id === A ? { ok: true, name: 'a.png', site: 'cdn.example', cosmos: 'duplicate' } : { error: { code: 'NOT_KEPT', words: 'Cosmos keeps pictures and videos only.' } }; },
  } };
  const s = self({ clc: { url: '  https://p.example/post  ' } }, hq);
  s.clcArrive();
  await s.clcLook();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.slice(0, 2), [['scan', 'https://p.example/post'], ['preview', A]]);
  assert.deepEqual(s.state.clc.previews, { [A]: 'data:image/png;base64,AAAA' });
  assert.equal(await s.clcSave(B), false);
  assert.equal(await s.clcSave(A), true);
  assert.equal(await s.clcSave('ffffffffffffffff'), false, 'an id not in the list is never sent');
  assert.deepEqual(calls.filter((c) => c[0] === 'save').map((c) => c[1]), [B, A]);
  assert.deepEqual(s.marks, [['collect', 'open'], ['collect-save', 'act']]);
  assert.equal(s.state.clc.saved[A].cosmos, 'duplicate');
  assert.equal(s.state.clc.failed[B], 'Cosmos keeps pictures and videos only.');
  s.clcToFeed();
  assert.equal(s.state.sub.cosmos, 'feed');
});

test('mixin: a preview that is not a picture data: URL is dropped; an empty link asks nothing', async () => {
  const calls = [];
  const hq = { collect: { scan: async () => { calls.push('scan'); return { ...ANSWER, error: null }; }, preview: async () => ({ dataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }), save: async () => ({}) } };
  const s = self({ clc: { url: '' } }, hq);
  assert.equal(await s.clcLook(), null);
  assert.deepEqual(calls, []);
  await s.clcLook('https://p.example/');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(s.state.clc.previews, {});
});
