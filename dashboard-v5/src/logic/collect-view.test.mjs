// Cosmos › Collect, the pure renderer half (logic/collect-view.mjs): main's answer cleaned into a fixed shape, numbers into honest words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clcClean, sizeText, dimsText, qualityText, stateWords, cosmosWords, skippedText, urlInfo, countText } from './collect-view.mjs';

const ROW = { id: '0123456789abcdef', kind: 'image', site: 'cdn.example', name: 'a.png', mime: 'image/png', width: 512, height: 384, bytes: 2048, quality: 'direct', via: 'direct', dimsFrom: 'header', previewable: true, problem: null };

test('clean: a good answer keeps its rows; malformed rows and unknown values are dropped, never guessed', () => {
  const r = clcClean({
    page: 'https://p.example/x', source: 'webpage', capability: { id: 'webpage', label: 'Public web page', state: 'limited' }, title: 'T',
    candidates: [ROW, { ...ROW, id: 'nope' }, { ...ROW, id: 'fedcba9876543210', kind: 'audio' }, { ...ROW, id: '1111111111111111', quality: 'amazing', width: -3, bytes: 'big', dimsFrom: 'vibes', problem: { code: 'NOT_KEPT', words: 'Cosmos keeps pictures and videos only.' } }],
    skipped: { audio: 2, other: 'x' }, warnings: [{ code: 'REDIRECTED', words: 'Followed 1 redirect.' }, null], next: 'n', error: null,
  });
  assert.equal(r.rows.length, 2);
  assert.equal(r.cap.state, 'limited');
  const odd = r.rows[1];
  assert.equal(odd.quality, 'unknown'); assert.equal(odd.width, null); assert.equal(odd.bytes, null); assert.equal(odd.dimsFrom, null);
  assert.deepEqual(odd.problem, { code: 'NOT_KEPT', words: 'Cosmos keeps pictures and videos only.' });
  assert.deepEqual(r.skipped, { audio: 2, other: 0 });
  assert.deepEqual(r.warnings, ['Followed 1 redirect.']);
  assert.equal(r.error, null);
});

test('clean: a string error (non-main sender) and garbage both become words', () => {
  assert.equal(clcClean({ error: 'not available here' }).error.words, 'not available here');
  assert.equal(clcClean(null).error.words, 'Collect could not do that.');
  assert.equal(clcClean({ capability: { state: 'magic' } }).cap, null);
});

test('words: sizes, dimensions with their source, quality, state, Cosmos answer, skipped', () => {
  assert.equal(sizeText(null), 'size not told');
  assert.equal(sizeText(900), '900 B');
  assert.equal(sizeText(2048), '2.0 KB');
  assert.equal(sizeText(5 * 1024 * 1024), '5.0 MB');
  assert.equal(dimsText(null, null, null), '');
  assert.equal(dimsText(1200, 630, 'header'), '1200 × 630 px (from the file)');
  assert.equal(dimsText(1200, null, 'page'), '1200 px wide (as the page says)');
  assert.equal(qualityText('largest-variant'), 'largest size the page offers');
  assert.equal(qualityText('unknown'), '');
  assert.equal(stateWords({ state: 'unavailable' }), 'Not read here');
  assert.equal(cosmosWords('duplicate'), 'already in the Feed');
  assert.equal(cosmosWords('???'), 'saved; Cosmos could not add it');
  assert.equal(skippedText({ audio: 1, other: 2 }), 'Not listed: 1 sound file and 2 other links (Cosmos keeps pictures and videos only).');
  assert.equal(skippedText({ audio: 0, other: 0 }), '');
  assert.equal(countText([{ kind: 'image' }, { kind: 'image' }, { kind: 'video' }]), '2 pictures · 1 video');
});

test('url: empty, too long, looks like a web address', () => {
  assert.deepEqual(urlInfo('  '), { empty: true, long: false, looksWeb: false });
  assert.equal(urlInfo('https://x.example/a').looksWeb, true);
  assert.equal(urlInfo('x'.repeat(2049)).long, true);
});
