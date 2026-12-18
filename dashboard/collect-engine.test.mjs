// Collect engine (dashboard/collect/*): the pure parts. Ported from the standalone collector's tests and adapted to HQ
// (the user agent, the robots token, the dependency-free page scanner, the Bridge naming rule, what Cosmos keeps).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { parseUrl, isPublicIp, redactUrl, resolvePublic } = require('./collect/url-safety.js');
const { decideType, kindOfMime } = require('./collect/sniff.js');
const { isAllowed } = require('./collect/robots.js');
const { UmcError, fromNative, fromStatus, toPublic, CATALOG } = require('./collect/errors.js');
const { scanHtml, bestFromSrcset } = require('./collect/html-scan.js');
const { detect, capability, nextFor } = require('./collect/sources.js');
const { KEPT, fileName, freeName } = require('./collect/names.js');
const { USER_AGENT } = require('./collect/net.js');

const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e.code; } };

test('parseUrl accepts public http(s) and strips fragments', () => {
  assert.equal(parseUrl('https://example.com/a/b.jpg?x=1#frag').href, 'https://example.com/a/b.jpg?x=1');
  assert.equal(parseUrl('  http://example.com  ').href, 'http://example.com/');
});

test('parseUrl rejects schemes, credentials, empties, control chars', () => {
  assert.equal(codeOf(() => parseUrl('file:///etc/passwd')), 'UNSUPPORTED_SCHEME');
  assert.equal(codeOf(() => parseUrl('javascript:alert(1)')), 'UNSUPPORTED_SCHEME');
  assert.equal(codeOf(() => parseUrl('data:image/png;base64,AAAA')), 'UNSUPPORTED_SCHEME');
  assert.equal(codeOf(() => parseUrl('ftp://example.com/x')), 'UNSUPPORTED_SCHEME');
  assert.equal(codeOf(() => parseUrl('https://user:pw@example.com/')), 'INVALID_URL');
  assert.equal(codeOf(() => parseUrl('')), 'INVALID_URL');
  assert.equal(codeOf(() => parseUrl('not a url')), 'INVALID_URL');
  assert.equal(codeOf(() => parseUrl('https://exa\nmple.com')), 'INVALID_URL');
});

test('parseUrl rejects local and private hostnames / literal addresses', () => {
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://10.1.2.3/x', 'http://192.168.1.1/',
    'http://172.16.5.5/', 'http://169.254.169.254/latest/meta-data', 'http://metadata.google.internal/', 'http://foo.local/',
    'http://intranet/', 'http://0.0.0.0/', 'http://[fe80::1]/', 'http://[fd00::1]/', 'http://2130706433/', 'http://0x7f000001/',
    'http://[::ffff:127.0.0.1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', 'http://100.64.0.1/']) {
    assert.equal(codeOf(() => parseUrl(u)), 'INVALID_URL', u);
  }
});

test('isPublicIp classifies v4 and v6 ranges', () => {
  assert.equal(isPublicIp('8.8.8.8'), true);
  assert.equal(isPublicIp('93.184.216.34'), true);
  assert.equal(isPublicIp('2606:4700::1111'), true);
  for (const ip of ['127.0.0.1', '10.0.0.1', '192.168.0.1', '172.31.255.255', '169.254.1.1', '224.0.0.1', '255.255.255.255',
    '0.0.0.0', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'ff02::1', '2001:db8::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:c0a8:101::']) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  assert.equal(isPublicIp('not-an-ip'), false);
});

test('resolvePublic: literal private IP is refused unless allowPrivate', async () => {
  await assert.rejects(resolvePublic('127.0.0.1'), (e) => e.code === 'INVALID_URL');
  const a = await resolvePublic('127.0.0.1', { allowPrivate: true });
  assert.equal(a[0].address, '127.0.0.1');
});

test('allowPrivate allowlist lifts the guard for named hosts only', async () => {
  await assert.rejects(resolvePublic('169.254.169.254', { allowPrivate: ['127.0.0.1'] }), (e) => e.code === 'INVALID_URL');
  assert.equal((await resolvePublic('127.0.0.1', { allowPrivate: ['127.0.0.1'] }))[0].address, '127.0.0.1');
  assert.equal(parseUrl('http://127.0.0.1/x', { allowPrivate: ['127.0.0.1'] }).hostname, '127.0.0.1');
  assert.equal(codeOf(() => parseUrl('http://10.0.0.1/x', { allowPrivate: ['127.0.0.1'] })), 'INVALID_URL');
});

test('redactUrl keeps origin+path only', () => {
  assert.equal(redactUrl('https://cdn.example.com/a/b.mp4?X-Amz-Signature=abc&token=1#x'), 'https://cdn.example.com/a/b.mp4');
  assert.equal(redactUrl('garbage'), '[invalid url]');
});

const B = (...bytes) => Uint8Array.from(bytes);
const S = (s) => new TextEncoder().encode(s);

test('bytes win over headers and extensions', () => {
  assert.deepEqual(decideType(B(0xff, 0xd8, 0xff, 0xe0, 0, 0), 'text/html', 'png'), { mime: 'image/jpeg', ext: 'jpg', kind: 'image', trusted: 'bytes' });
  assert.equal(decideType(B(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a), 'application/octet-stream', 'exe').ext, 'png');
  assert.equal(decideType(S('GIF89a....'), '', '').mime, 'image/gif');
  assert.equal(decideType(S('RIFF....WEBPVP8 '), '', '').mime, 'image/webp');
  assert.equal(decideType(S('RIFF....WAVEfmt '), '', '').mime, 'audio/wav');
  assert.equal(decideType(S('....ftypisom....'), '', '').mime, 'video/mp4');
  assert.equal(decideType(S('....ftypM4A ....'), '', '').mime, 'audio/mp4');
  assert.equal(decideType(S('....ftypqt  ....'), '', '').mime, 'video/quicktime');
  assert.equal(decideType(S('....ftypavif....'), '', '').mime, 'image/avif');
  assert.equal(decideType(B(0x1a, 0x45, 0xdf, 0xa3, ...S('....webm....')), '', '').mime, 'video/webm');
  assert.equal(decideType(S('OggS....'), '', '').mime, 'audio/ogg');
  assert.equal(decideType(S('ID3....'), '', '').mime, 'audio/mpeg');
  assert.equal(decideType(B(0xff, 0xfb, 0x90, 0x00), '', '').mime, 'audio/mpeg');
});

test('HTML and manifests are recognized so they are refused as media', () => {
  assert.equal(decideType(S('<!DOCTYPE html><html>'), 'image/jpeg', 'jpg').kind, 'html');
  assert.equal(decideType(S('  <html lang=en>'), 'image/jpeg', 'jpg').kind, 'html');
  assert.equal(decideType(S('#EXTM3U\n#EXT-X-VERSION:3'), 'video/mp4', 'mp4').kind, 'manifest');
  assert.equal(decideType(S('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>'), '', '').mime, 'image/svg+xml');
});

test('declared media type is accepted when bytes are not recognizably something else', () => {
  assert.deepEqual(decideType(B(1, 2, 3, 4, 5, 6, 7, 8), 'image/x-unknown', 'jpg'), { mime: 'image/x-unknown', ext: 'jpg', kind: 'image', trusted: 'header' });
  assert.equal(decideType(B(1, 2, 3, 4), 'application/octet-stream', 'mp4').trusted, 'extension');
  assert.equal(decideType(B(1, 2, 3, 4), 'application/octet-stream', 'exe').kind, 'other');
  assert.equal(decideType(B(1, 2, 3, 4), 'text/plain', 'jpg').kind, 'other');
  assert.equal(decideType(new Uint8Array(0), 'video/mp4', '').ext, 'mp4');
});

test('kindOfMime', () => {
  assert.equal(kindOfMime('IMAGE/JPEG; charset=x'), 'image');
  assert.equal(kindOfMime('application/vnd.apple.mpegurl'), 'manifest');
  assert.equal(kindOfMime(undefined), 'other');
});

const txt = `
User-agent: *
Disallow: /private/
Allow: /private/ok.html
Disallow: /*.pdf$

User-agent: WorkspaceHQ-Collect
Disallow: /nope/
`;

test('robots: star group, longest match, wildcards, anchors', () => {
  assert.equal(isAllowed(txt, '/public/x.html', 'otherbot'), true);
  assert.equal(isAllowed(txt, '/private/x.html', 'otherbot'), false);
  assert.equal(isAllowed(txt, '/private/ok.html', 'otherbot'), true);
  assert.equal(isAllowed(txt, '/docs/a.pdf', 'otherbot'), false);
  assert.equal(isAllowed(txt, '/docs/a.pdfx', 'otherbot'), true);
});

test('robots: our own group wins over *', () => {
  assert.equal(isAllowed(txt, '/nope/x'), false);
  assert.equal(isAllowed(txt, '/private/x.html'), true);   // our group has no /private rule
});

test('robots: empty/missing/garbage means allowed', () => {
  assert.equal(isAllowed('', '/x'), true);
  assert.equal(isAllowed(null, '/x'), true);
  assert.equal(isAllowed('garbage ::: text', '/x'), true);
});

test('taxonomy codes all have message + next', () => {
  for (const [k, v] of Object.entries(CATALOG)) { assert.ok(v.message, k); assert.equal(typeof v.next, 'string'); }
});
test('native + status mapping; public shape carries no stack or url', () => {
  assert.equal(fromNative({ code: 'ENOSPC' }).code, 'DISK_FULL');
  assert.equal(fromNative({ code: 'ETIMEDOUT' }).code, 'NETWORK_TIMEOUT');
  assert.equal(fromNative({ code: 'ENOTFOUND' }).code, 'SOURCE_UNAVAILABLE');
  assert.equal(fromNative({ name: 'AbortError' }).code, 'CANCELLED');
  assert.equal(fromStatus(403).code, 'ACCESS_DENIED');
  assert.equal(fromStatus(429, { 'retry-after': '7' }).extra.retryAfterMs, 7000);
  assert.equal(fromStatus(503).code, 'SOURCE_UNAVAILABLE');
  const p = toPublic(new UmcError('FILE_TOO_LARGE', '3 GB'));
  assert.deepEqual(Object.keys(p).sort(), ['code', 'detail', 'extra', 'message', 'next']);
  assert.equal(new UmcError('ACCESS_DENIED').permanent, true);
  assert.equal(new UmcError('RATE_LIMITED').permanent, false);
  assert.equal(new UmcError('BOGUS').code, 'SOURCE_UNAVAILABLE');
});


const fixture = (n) => fs.readFileSync(path.join(__dirname, '__fixtures__', 'collect-' + n), 'utf8');
const byUrl = (r, u) => r.candidates.find((c) => c.sourceUrl === u);

test('gallery fixture: elements, srcset, picture, video, audio, og, json-ld, links', () => {
  const r = scanHtml(fixture('gallery.html'), 'https://site.example/posts/42');
  assert.equal(r.title, 'Autumn gallery');
  const urls = r.candidates.map((c) => c.sourceUrl);
  assert.ok(urls.includes('https://cdn.example/img/one-2048.jpg'), 'largest srcset entry');
  assert.equal(byUrl(r, 'https://cdn.example/img/one-2048.jpg').quality, 'largest-variant');
  assert.equal(byUrl(r, 'https://cdn.example/img/one-2048.jpg').width, 2048);
  assert.ok(urls.includes('https://site.example/posts/relative/two.png'), 'relative src resolved');
  assert.ok(urls.includes('https://cdn.example/pic/three@2x.avif'), 'picture source, densest variant');
  assert.equal(byUrl(r, 'https://cdn.example/pic/three@2x.avif').quality, 'largest-variant');
  assert.ok(urls.includes('https://cdn.example/v/clip.mp4'), 'video source');
  assert.equal(byUrl(r, 'https://cdn.example/v/clip.mp4').kind, 'video');
  assert.equal(byUrl(r, 'https://cdn.example/v/poster.jpg').quality, 'thumbnail');
  assert.ok(urls.includes('https://cdn.example/a/song.mp3'), 'audio');
  assert.equal(byUrl(r, 'https://cdn.example/og.jpg').via.includes('og:image'), true);
  assert.equal(byUrl(r, 'https://cdn.example/og.jpg').width, 1200);
  assert.equal(byUrl(r, 'https://cdn.example/og.jpg').height, 630);
  assert.equal(byUrl(r, 'https://cdn.example/ld/photo.jpg').title, 'Leaf close-up');
  assert.ok(byUrl(r, 'https://cdn.example/ld/movie.mp4'), 'json-ld video');
  assert.ok(urls.includes('https://cdn.example/dl/raw-file.mov'), 'linked media file');
  assert.ok(!urls.includes('https://site.example/posts/other-page'), 'non-media links ignored');
  assert.ok(!urls.some((u) => u.startsWith('data:')), 'data: urls ignored');
  assert.ok(!urls.includes('https://track.example/pixel.gif'), '1x1 pixel ignored');
  assert.ok(!urls.some((u) => u.includes('javascript')), 'javascript: ignored');
  assert.equal(r.truncated, false);
});

test('base href and dedup merge', () => {
  const html = `<html><head><base href="https://b.example/root/"></head><body>
    <img src="x.jpg" width="100"><img src="x.jpg" height="50" alt="same">
    <meta property="og:image" content="x.jpg"></body></html>`;
  const r = scanHtml(html, 'https://a.example/page');
  assert.equal(r.candidates.length, 1);
  const c = r.candidates[0];
  assert.equal(c.sourceUrl, 'https://b.example/root/x.jpg');
  assert.equal(c.width, 100); assert.equal(c.height, 50);
  assert.deepEqual(c.via, ['img', 'og:image']);
});

test('candidate cap marks partial results', () => {
  const imgs = Array.from({ length: 50 }, (_, i) => `<img src="/i/${i}.jpg">`).join('');
  const r = scanHtml(`<html><body>${imgs}</body></html>`, 'https://x.example/', { maxCandidates: 10 });
  assert.equal(r.candidates.length, 10);
  assert.equal(r.truncated, true);
  assert.equal(r.dropped, 40);
});

test('malformed html and hostile content never throw', () => {
  assert.doesNotThrow(() => scanHtml('<img src="<script>"><<<>>><a href="javascript:x">', 'https://x.example/'));
  assert.doesNotThrow(() => scanHtml('<script type="application/ld+json">{not json</script>', 'https://x.example/'));
  const r = scanHtml('<a href="file:///etc/passwd.jpg">x</a><img src="http://127.0.0.1/x.jpg">', 'https://x.example/');
  // private-address candidates are still LISTED here (pure parser); the
  // network layer refuses them when fetched — the parser's job is only scheme safety.
  assert.ok(!r.candidates.some((c) => c.sourceUrl.startsWith('file:')));
});

test('bestFromSrcset picks the largest width or density', () => {
  assert.equal(bestFromSrcset('a.jpg 320w, b.jpg 1280w, c.jpg 640w').url, 'b.jpg');
  assert.equal(bestFromSrcset('a.jpg 1x, b.jpg 2x').url, 'b.jpg');
  assert.equal(bestFromSrcset(''), null);
});

// ---- HQ-specific ------------------------------------------------------------------------------------------------

test('scanner: script and style bodies are never read as markup; quoted ">" stays inside the attribute', () => {
  const html = `<title>T &amp; U</title><script>var s = "<img src='/evil.jpg'>";</script><style>.x{background:url(/bg.png)}</style>
    <img alt="a > b" src="/ok.jpg"><!-- <img src="/commented.jpg"> --><IMG SRC='/upper.PNG'><textarea><img src="/ta.jpg"></textarea>`;
  const r = scanHtml(html, 'https://p.example/x');
  const urls = r.candidates.map((c) => c.sourceUrl);
  assert.equal(r.title, 'T & U');
  assert.deepEqual(urls, ['https://p.example/ok.jpg', 'https://p.example/upper.PNG']);
  assert.equal(r.candidates[0].title, 'a > b');
});

test('scanner: entities in attributes are decoded, an unclosed tag at the end does not throw', () => {
  const r = scanHtml('<img src="/a.jpg?x=1&amp;y=2"><img src="/b.jpg', 'https://p.example/');
  assert.equal(r.candidates[0].sourceUrl, 'https://p.example/a.jpg?x=1&y=2');
  assert.doesNotThrow(() => scanHtml('<', 'https://p.example/'));
  assert.doesNotThrow(() => scanHtml('<a href=', 'https://p.example/'));
  assert.doesNotThrow(() => scanHtml('<script type="application/ld+json">' + '['.repeat(5000), 'https://p.example/'));
});

test('scanner: a large hostile page stays linear (well under a second)', () => {
  const big = '<div a="1" b=\'2\' c=3>'.repeat(60000) + '<<<<<<'.repeat(20000) + '<img src="/last.jpg">';
  const t = Date.now();
  const r = scanHtml(big, 'https://p.example/');
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`);
  assert.equal(r.candidates.length, 1);
});

test('sources: platform pages are named, their own file links are direct, YouTube never', () => {
  assert.equal(detect('https://www.instagram.com/p/abc/').source, 'instagram');
  assert.equal(detect('https://www.tiktok.com/@a/video/1').source, 'tiktok');
  assert.equal(detect('https://www.reddit.com/r/x/comments/1/y/').source, 'reddit');
  assert.equal(detect('https://i.redd.it/abc.jpg').source, 'direct');
  assert.equal(detect('https://64.media.tumblr.com/a/b.gif').source, 'direct');
  assert.equal(detect('https://www.youtube.com/x.mp4').source, 'youtube');
  assert.equal(detect('https://site.example/post/1').source, 'webpage');
  assert.equal(capability('reddit').state, 'authorization-required');
  assert.equal(capability('instagram').state, 'unavailable');
  assert.match(nextFor('instagram'), /Find the best version/);
});

test('names: the Bridge rule picks the folder and the name, the bytes pick the extension', () => {
  assert.deepEqual(fileName('CDN.Example', 'https://cdn.example/a/photo%20one.JPG?x=1', 'image', 'image/png'), { site: 'cdn.example', name: 'photo one.png' });
  assert.deepEqual(fileName('x.example', 'https://x.example/con.jpg', 'image', 'image/jpeg'), { site: 'x.example', name: 'image-con.jpg' });
  assert.equal(fileName('x.example', 'https://x.example/', 'video', 'video/webm').name, 'video.webm');
  assert.equal(fileName('x.example', 'https://x.example/a/..%2F..%2Fescape.png', 'image', 'image/png').name.includes('/'), false);
  const taken = new Set([path.join('d', 'a.png'), path.join('d', 'a (2).png')]);
  assert.equal(freeName('d', 'a.png', (p) => taken.has(p)), 'a (3).png');
});

test('names: what Collect saves is exactly what Cosmos keeps as a clip', async () => {
  const clips = await import('./cosmos/clips.mjs');
  const samples = {
    'image/png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
    'image/jpeg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]),
    'image/gif': Buffer.from('GIF89a\0\0\0\0\0\0'),
    'image/webp': Buffer.from('RIFF\0\0\0\0WEBPVP8 '),
    'video/mp4': Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom\0\0\0\0')]),
    'video/quicktime': Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  \0\0\0\0')]),
    'video/webm': Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('\0\0\0\0\x42\x82\x84webm')]),
  };
  assert.deepEqual(Object.keys(KEPT).sort(), Object.keys(samples).sort());
  for (const [mime, bytes] of Object.entries(samples)) {
    const ours = decideType(bytes, '', '');
    assert.equal(ours.mime, mime, mime);
    const theirs = clips.sniff(bytes);
    assert.ok(theirs, `Cosmos keeps ${mime}`);
    assert.equal(theirs.mime, mime);
    assert.equal(theirs.ext, '.' + KEPT[mime]);
  }
  // Collect is the stricter side: AVIF/HEIC carry an ftyp box, which Cosmos's sniff takes for MP4 (a pre-existing looseness
  // noted in HANDOFF); Collect refuses them as NOT_KEPT so a still picture is never saved as a video clip.
  assert.equal(KEPT[decideType(Buffer.from('....ftypavif....'), '', '').mime], undefined);
  assert.equal(KEPT[decideType(Buffer.from('....ftypheic....'), '', '').mime], undefined);
});

test('net: an honest, fixed user agent', () => {
  assert.equal(USER_AGENT, 'WorkspaceHQ-Collect/1.0 (local desktop app)');
});
