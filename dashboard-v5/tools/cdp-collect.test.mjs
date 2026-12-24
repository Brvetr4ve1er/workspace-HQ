// node --test dashboard-v5/tools/cdp-collect.test.mjs
// The Collect cdp scenarios need the Electron harness, so this pins what plain Node can: the factory's shape, that every in-page snippet is
// valid JavaScript, that each scenario stops at a failed fresh() and touches nothing, and that a view that never shows is reported with
// the fake and the page put back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeCollectScenarios, PAGE } from './cdp-collect.mjs';

const NAMES = ['collect-look', 'collect-save', 'collect-refused', 'collect-platform', 'collect-feed-unchanged'];

test('the factory returns exactly the five scenarios, each an async function of one argument', () => {
  const S = makeCollectScenarios({ fresh: async () => null, sleep: async () => {} });
  assert.deepEqual(Object.keys(S).sort(), NAMES.slice().sort());
  for (const [name, fn] of Object.entries(S)) { assert.equal(typeof fn, 'function', name); assert.equal(fn.length, 1, name); }
});

test('every in-page snippet is valid JavaScript', () => {
  const id = '1a2b3c4d5e6f7a8b';
  const snippets = [PAGE.view, PAGE.text, PAGE.rows, PAGE.row(id), PAGE.rowText(id), PAGE.saveOff(id), PAGE.clickSave(id), PAGE.previews, PAGE.remoteSrc,
    PAGE.button('url'), PAGE.calls('collect.scan'), PAGE.callArgs('collect.save'), PAGE.marks('collect-save', 'act'), PAGE.mode('refuse'), PAGE.type('x'), PAGE.enter, PAGE.go, PAGE.goFeed, PAGE.reset];
  for (const s of snippets) assert.doesNotThrow(() => new vm.Script(s), s.slice(0, 80));
});

test('each scenario returns the failed fresh() answer and touches nothing', async () => {
  const evals = [];
  const t = { evaluate: async (s) => { evals.push(s); return null; }, waitFor: async () => false, errors: () => [], clearErrors() {} };
  const S = makeCollectScenarios({ fresh: async () => ['the app never mounted'], sleep: async () => {} });
  for (const name of NAMES) assert.deepEqual(await S[name](t), ['the app never mounted'], name);
  assert.equal(evals.length, 0);
});

test('a view that never shows is reported, and the page and the fake are reset', async () => {
  const evals = [];
  const t = { evaluate: async (s) => { evals.push(s); return /\.length$|calls/.test(s) ? 0 : ''; }, waitFor: async () => false, errors: () => [], clearErrors() {} };
  const S = makeCollectScenarios({ fresh: async () => null, sleep: async () => {} });
  for (const name of NAMES) {
    evals.length = 0;
    const out = await S[name](t);
    assert.ok(out.length > 0, name);
    assert.ok(evals.some((s) => s.includes('hqFake.reset(true)')), name + ' leaves the fake as it found it');
    assert.ok(evals.some((s) => s.includes("sessionStorage.removeItem('hqFake:collect')")), name + ' puts the fake state back');
  }
});
