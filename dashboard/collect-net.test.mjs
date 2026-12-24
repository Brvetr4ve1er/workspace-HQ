// Collect over a real socket: dashboard/collect/{net,resolve}.js and dashboard/collect.js against the local fixture server
// (__fixtures__/collect-server.cjs, 127.0.0.1 only). The address guard is lifted for that ONE host in these tests
// (allowPrivate ['127.0.0.1']); production never passes it (collect.js init() has no such option).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { start } = require('./__fixtures__/collect-server.cjs');
const { look } = require('./collect/resolve.js');
const { request, readBounded } = require('./collect/net.js');
const collect = require('./collect.js');

const LOCAL = ['127.0.0.1'];
const CTX = () => ({ allowPrivate: LOCAL, timeoutMs: 4000, probeBudgetMs: 6000 });
let S;
before(async () => { S = await start(); });
after(async () => { await S.close(); });

test('direct: a png is read from its bytes, with size, dimensions from the header and quality direct', async () => {
  const r = await look(`${S.base}/a.png`, CTX());
  assert.equal(r.error, null);
  assert.equal(r.source, 'direct');
  assert.equal(r.candidates.length, 1);
  const c = r.candidates[0];
  assert.equal(c.kind, 'image'); assert.equal(c.mime, 'image/png'); assert.equal(c.trusted, 'bytes');
  assert.equal(c.bytes, S.fixtures.PNG.length); assert.equal(c.width, 512); assert.equal(c.height, 384); assert.equal(c.dimsFrom, 'header');
  assert.equal(c.quality, 'direct'); assert.match(c.id, /^[0-9a-f]{16}$/);
});

test('direct: a wrong content-type is corrected from the bytes; jpeg dimensions parsed', async () => {
  assert.equal((await look(`${S.base}/mislabeled.jpg`, CTX())).candidates[0].mime, 'image/png');
  const j = await look(`${S.base}/b.jpg`, CTX());
  assert.equal(j.candidates[0].mime, 'image/jpeg'); assert.equal(j.candidates[0].width, 128); assert.equal(j.candidates[0].height, 256);
});

test('direct: a "file" that is a web page is read as a page', async () => {
  const r = await look(`${S.base}/page-as.jpg`, CTX());
  assert.equal(r.error, null);
  assert.equal(r.source, 'webpage');
  assert.ok(r.warnings.some((w) => w.code === 'LINK_IS_PAGE'));
  assert.equal(r.title, 'Not a file');
  assert.equal(r.candidates[0].sourceUrl, `${S.base}/a.png`);
});

test('direct: a stream manifest and a non-media file are refused, never saved', async () => {
  assert.equal((await look(`${S.base}/stream.m3u8`, CTX())).error.code, 'UNSUPPORTED_MEDIA');
  assert.equal((await look(`${S.base}/big.bin`, CTX())).error.code, 'UNSUPPORTED_MEDIA');
});

test('status words: 403 ACCESS_DENIED, 404 SOURCE_UNAVAILABLE, 429 RATE_LIMITED', async () => {
  assert.equal((await look(`${S.base}/forbidden`, CTX())).error.code, 'ACCESS_DENIED');
  assert.equal((await look(`${S.base}/missing`, CTX())).error.code, 'SOURCE_UNAVAILABLE');
  assert.equal((await look(`${S.base}/ratelimited`, CTX())).error.code, 'RATE_LIMITED');
});

test('page: candidates from the HTML, metadata and JSON-LD, then sampled for type and size', async () => {
  const r = await look(`${S.base}/gallery`, CTX());
  assert.equal(r.error, null);
  assert.equal(r.source, 'webpage'); assert.equal(r.title, 'Local gallery');
  const by = (p) => r.candidates.find((c) => c.sourceUrl === `${S.base}${p}`);
  assert.equal(by('/a.png').width, 512); assert.equal(by('/a.png').quality, 'metadata'); assert.equal(by('/a.png').bytes, S.fixtures.PNG.length);
  assert.equal(by('/b.jpg').mime, 'image/jpeg'); assert.equal(by('/b.jpg').title, 'B'); assert.equal(by('/b.jpg').dimsFrom, 'header');
  assert.equal(by('/mislabeled.jpg').mime, 'image/png');
  assert.equal(by('/clip.mp4').kind, 'video'); assert.equal(by('/clip.mp4').bytes, S.fixtures.MP4.length);
  assert.equal(by('/missing.png').problem.code, 'SOURCE_UNAVAILABLE');
  assert.equal(by('/stream.m3u8'), undefined, 'a manifest link is never listed as media');
  assert.ok(r.candidates.find((c) => c.sourceUrl.includes(':9/')).problem, 'an unreachable file says so');
  assert.ok(r.candidates.every((c) => c.pageUrl === `${S.base}/gallery` && /^[0-9a-f]{16}$/.test(c.id)));
  assert.ok(S.log.every((l) => /^WorkspaceHQ-Collect\/1\.0/.test(l.ua)), 'every request carries the honest user agent');
});

test('page: robots.txt is always read first and a disallowed page is not read', async () => {
  const before = S.log.length;
  const r = await look(`${S.base}/private/page`, CTX());
  assert.equal(r.error.code, 'ROBOTS_OR_POLICY_BLOCK');
  const asked = S.log.slice(before).map((l) => l.url);
  assert.deepEqual(asked, ['/robots.txt'], 'only robots.txt was asked for');
});

test('platform pages are not read; they say what to do instead', async () => {
  const ig = await look('https://www.instagram.com/p/abc/', CTX());
  assert.equal(ig.error.code, 'UNSUPPORTED_SOURCE'); assert.equal(ig.capability.state, 'unavailable'); assert.equal(ig.candidates.length, 0);
  assert.match(ig.next, /Find the best version/);
  const rd = await look('https://www.reddit.com/r/pics/comments/x/y/', CTX());
  assert.equal(rd.error.code, 'AUTHORIZATION_REQUIRED'); assert.equal(rd.capability.state, 'authorization-required');
  assert.equal((await look('https://youtu.be/x', CTX())).error.code, 'UNSUPPORTED_SOURCE');
});

test('bad input and private addresses: refused before any request', async () => {
  assert.equal((await look('nope', CTX())).error.code, 'INVALID_URL');
  assert.equal((await look('http://10.0.0.1/x.png', CTX())).error.code, 'INVALID_URL');
  assert.equal((await look('http://169.254.169.254/latest/meta-data', CTX())).error.code, 'INVALID_URL');
  assert.equal((await look(`${S.base}/a.png`, {})).error.code, 'INVALID_URL', 'the loopback fixture itself is refused without the test allowance');
});

test('net: redirects are followed, checked again at every hop, and bounded', async () => {
  const ok = await request(`${S.base}/redir`, { allowPrivate: LOCAL });
  assert.equal(ok.status, 200); assert.equal(ok.hops.length, 1); ok.res.resume();
  await assert.rejects(request(`${S.base}/redir-private`, { allowPrivate: LOCAL }), (e) => e.code === 'INVALID_URL' && /redirect/.test(e.detail));
  await assert.rejects(request(`${S.base}/redir-file`, { allowPrivate: LOCAL }), (e) => e.code === 'UNSUPPORTED_SCHEME');
  await assert.rejects(request(`${S.base}/redir-loop`, { allowPrivate: LOCAL, maxRedirects: 3 }), (e) => e.code === 'SOURCE_UNAVAILABLE' && /redirects/.test(e.detail));
});

test('net: timeouts and size caps', async () => {
  await assert.rejects(request(`${S.base}/slow?ms=1500`, { allowPrivate: LOCAL, timeoutMs: 300 }), (e) => e.code === 'NETWORK_TIMEOUT');
  const st = await request(`${S.base}/stall`, { allowPrivate: LOCAL, idleMs: 300 });
  await assert.rejects(readBounded(st.res, 10000), (e) => e.code === 'NETWORK_TIMEOUT');
  const big = await request(`${S.base}/big.bin`, { allowPrivate: LOCAL });
  await assert.rejects(readBounded(big.res, 1024), (e) => e.code === 'FILE_TOO_LARGE');
});

// ---- dashboard/collect.js ---------------------------------------------------------------------------------------

function harness(o = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-collect-'));
  const grabRoot = path.join(root, 'grabs');
  fs.mkdirSync(grabRoot);
  const clips = [];
  const logs = [];
  const addClip = o.addClip || (async (a) => { clips.push(a); return { ok: true, indexed: true }; });
  const api = collect.create({ grabRoot, addClip, allowPrivate: LOCAL, log: (s) => logs.push(s), now: o.now });
  return { api, root, grabRoot, clips, logs, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('scan: the renderer gets ids and words, never a source address or a query string', async () => {
  const h = harness();
  try {
    const r = await h.api.scan(`${S.base}/gallery?token=secret-value#frag`);
    assert.equal(r.error, null);
    assert.equal(r.page, `${S.base}/gallery`, 'the page is shown without its query string');
    const text = JSON.stringify(r);
    assert.ok(!text.includes('secret-value'));
    assert.ok(!/https?:\/\/127\.0\.0\.1:\d+\/(a|b|clip|mislabeled)/.test(text), 'no candidate address crosses');
    for (const c of r.candidates) {
      assert.deepEqual(Object.keys(c).sort(), ['bytes', 'dimsFrom', 'height', 'id', 'kind', 'mime', 'name', 'previewable', 'problem', 'quality', 'site', 'via', 'width']);
      assert.match(c.id, /^[0-9a-f]{16}$/);
      assert.ok(c.kind === 'image' || c.kind === 'video');
    }
    const png = r.candidates.find((c) => c.name === 'a.png');
    assert.equal(png.site, '127.0.0.1'); assert.equal(png.previewable, true);
    assert.equal(r.candidates.find((c) => c.kind === 'video').previewable, false, 'videos get no preview');
  } finally { h.done(); }
});

test('preview: only for a candidate main marked previewable; a data: URL of a verified picture', async () => {
  const h = harness();
  try {
    const r = await h.api.scan(`${S.base}/gallery`);
    const png = r.candidates.find((c) => c.name === 'a.png');
    const p = await h.api.preview(png.id);
    assert.ok(p.dataUrl.startsWith('data:image/png;base64,'));
    const vid = r.candidates.find((c) => c.kind === 'video');
    assert.equal((await h.api.preview(vid.id)).error.code, 'NO_PREVIEW');
    assert.equal((await h.api.preview('0123456789abcdef')).error.code, 'NO_PREVIEW');
    assert.equal((await h.api.preview('../../etc')).error.code, 'INVALID_URL');
  } finally { h.done(); }
});

test('save: one file into grabs/<site>/ named by the Bridge rule, then Cosmos addClip with the page', async () => {
  const h = harness();
  try {
    const r = await h.api.scan(`${S.base}/gallery`);
    const jpg = r.candidates.find((c) => c.name === 'b.jpg');
    const s = await h.api.save(jpg.id);
    assert.deepEqual(s, { ok: true, name: 'b.jpg', site: '127.0.0.1', cosmos: 'added' });
    const file = path.join(h.grabRoot, '127.0.0.1', 'b.jpg');
    assert.deepEqual(fs.readFileSync(file), S.fixtures.JPG);
    assert.equal(h.clips.length, 1);
    assert.equal(h.clips[0].abs, file); assert.equal(h.clips[0].grabRoot, h.grabRoot);
    assert.equal(h.clips[0].pageUrl, `${S.base}/gallery`); assert.equal(h.clips[0].pageTitle, 'Local gallery');
    assert.deepEqual(fs.readdirSync(path.join(h.grabRoot, '127.0.0.1')), ['b.jpg'], 'no partial file is left');
    // the same file again: never overwritten, a new name
    const again = await h.api.save(jpg.id);
    assert.equal(again.name, 'b (2).jpg');
    // the extension follows the bytes: mislabeled.jpg is a png
    const mis = r.candidates.find((c) => c.name === 'mislabeled.png');
    assert.equal((await h.api.save(mis.id)).name, 'mislabeled.png');
  } finally { h.done(); }
});

test('save: Cosmos answers are passed on in words (duplicate, no folder, failed) and the file stays saved', async () => {
  for (const [answer, word] of [[{ ok: true, duplicate: true }, 'duplicate'], [{ ok: false, status: 409, error: 'x' }, 'no-folder'], [{ ok: false, status: 500 }, 'failed']]) {
    const h = harness({ addClip: async () => answer });
    try {
      const r = await h.api.scan(`${S.base}/a.png`);
      const s = await h.api.save(r.candidates[0].id);
      assert.equal(s.ok, true); assert.equal(s.cosmos, word);
      assert.ok(fs.existsSync(path.join(h.grabRoot, '127.0.0.1', 'a.png')));
    } finally { h.done(); }
  }
});

test('save: refuses what Cosmos would not keep, a short transfer, and an id that is not in the latest Look', async () => {
  const h = harness();
  try {
    const page = await h.api.scan(`${S.base}/gallery`);
    const stale = page.candidates[0].id;
    await h.api.scan(`${S.base}/a.png`);
    assert.equal((await h.api.save(stale)).error.code, 'GONE');
    const short = await h.api.scan(`${S.base}/short-full.png`);
    assert.equal(short.candidates.length, 1, 'the ranged probe sees a whole png');
    const s = await h.api.save(short.candidates[0].id);
    assert.ok(s.error && ['INTEGRITY_CHECK_FAILED', 'NETWORK_TIMEOUT'].includes(s.error.code), JSON.stringify(s));
    assert.ok(!fs.existsSync(path.join(h.grabRoot, '127.0.0.1', 'short-full.png')), 'nothing saved from a short transfer');
    const site = path.join(h.grabRoot, '127.0.0.1');
    assert.ok(!fs.existsSync(site) || fs.readdirSync(site).every((n) => !n.endsWith('.part')), 'no partial file left');
  } finally { h.done(); }
});

test('save: a link planted as the site folder is refused', { skip: process.platform === 'win32' }, async () => {
  const h = harness();
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-collect-out-'));
  try {
    fs.symlinkSync(elsewhere, path.join(h.grabRoot, '127.0.0.1'));
    const r = await h.api.scan(`${S.base}/a.png`);
    const s = await h.api.save(r.candidates[0].id);
    assert.equal(s.error.code, 'FILE_CONFLICT');
    assert.deepEqual(fs.readdirSync(elsewhere), []);
  } finally { h.done(); fs.rmSync(elsewhere, { recursive: true, force: true }); }
});

test('limits: 30 Looks an hour, then words; the hour moves on', async () => {
  let t = 0;
  const h = harness({ now: () => t });
  try {
    for (let i = 0; i < 30; i++) assert.notEqual((await h.api.scan('nope-' + i + '.example')).error?.code, 'LIMIT');
    assert.equal((await h.api.scan('https://x.example/')).error.code, 'LIMIT');
    t = 3600e3 + 1;
    assert.notEqual((await h.api.scan('nope')).error?.code, 'LIMIT');
  } finally { h.done(); }
});

test('init: the three channels answer the main window only', async () => {
  const handlers = {};
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const mainFrame = { url: 'file:///app/index.html' };
  const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, mainFrame } };
  collect.init({ ipcMain, getWin: () => win, grabRoot: '/nowhere', addClip: async () => ({ ok: true }) });
  assert.deepEqual(Object.keys(handlers).sort(), ['hq:collect:preview', 'hq:collect:save', 'hq:collect:scan']);
  const other = { sender: {}, senderFrame: mainFrame };
  for (const ch of Object.keys(handlers)) assert.deepEqual(await handlers[ch](other, { url: 'https://x.example/', id: '0123456789abcdef' }), { error: 'not available here' });
  const own = { sender: win.webContents, senderFrame: mainFrame };
  assert.equal((await handlers['hq:collect:scan'](own, { url: 'nope' })).error.code, 'INVALID_URL');
});
