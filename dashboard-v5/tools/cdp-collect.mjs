// CDP scenarios for Cosmos › Collect (paste one link, Look, Save one file per click). cdp-gate.mjs merges them:
//   Object.assign(SCENARIOS, makeCollectScenarios({ fresh, sleep }));
// This file imports nothing from cdp-gate.mjs (the helpers are passed in) and does nothing on import: no socket, no timer, no process hook.
//
//   node tools/cdp-gate.mjs --port 9342 --scenario collect-look,collect-save,collect-refused,collect-platform,collect-feed-unchanged   (needs --preload=fake)
//
// The fake preload answers hq.collect.* with an INVENTED page on page.example (three files: a previewable picture, a video, an AVIF that
// Cosmos would not keep). sessionStorage "hqFake:collect" picks a state: platform, error, refuse, no-folder. The real network and file work is
// pinned in dashboard/collect-net.test.mjs against a local fixture server. Each scenario ends with hqFake.reset(true), the state back to its
// default, Cosmos's remembered sub back to Feed (so a later scenario that presses 0 lands on Feed) and the page on Home.
//
//   collect-look            the sub-view asks nothing on arrival (one open mark), Look sends the typed link only, rows show words main gave, one preview per previewable row, no remote address in the page
//   collect-save            Save sends the row id only, says where the file went and what Cosmos did, sends exactly ONE act mark; the problem row's Save is off
//   collect-refused         a refused Save says main's words on the row and marks nothing; a failed Look says what happened and what to do next
//   collect-platform        an Instagram link is not read: the state, the words and the next step (the Bridge) show, and no row is offered
//   collect-feed-unchanged  Cosmos › Feed still renders its own view (and not Collect); Collect does not read the library on arrival

const VIEW = `document.querySelector('[data-clc="view"]')`;
const ROW_ID = '1a2b3c4d5e6f7a8b', VIDEO_ID = '2b3c4d5e6f7a8b9c', PROBLEM_ID = '3c4d5e6f7a8b9c0d';
export const PAGE = Object.freeze({
  view: VIEW,
  text: `(${VIEW} ? ${VIEW}.textContent.replace(/\\s+/g, ' ') : '')`,
  rows: `[...document.querySelectorAll('[data-clc="row"]')].map((r) => r.getAttribute('data-id'))`,
  row: (id) => `document.querySelector('[data-clc="row"][data-id="${id}"]')`,
  rowText: (id) => `(() => { const r = document.querySelector('[data-clc="row"][data-id="${id}"]'); return r ? r.textContent.replace(/\\s+/g, ' ') : ''; })()`,
  saveOff: (id) => `(() => { const b = document.querySelector('[data-clc="row"][data-id="${id}"] [data-clc="save"]'); return b ? !!b.disabled : null; })()`,
  clickSave: (id) => `(() => { const b = document.querySelector('[data-clc="row"][data-id="${id}"] [data-clc="save"]'); if (!b) return false; b.click(); return true; })()`,
  previews: `document.querySelectorAll('[data-clc="preview"]').length`,
  remoteSrc: `[...document.querySelectorAll('img, video, source')].filter((n) => /^https?:/i.test(n.getAttribute('src') || '')).length`,
  button: (kind) => `document.querySelector('[data-clc="${kind}"]')`,
  calls: (method) => `hqFake.calls(${JSON.stringify(method)}).length`,
  callArgs: (method) => `hqFake.calls(${JSON.stringify(method)}).map((c) => c.args)`,
  marks: (surface, action) => `hqFake.calls('use').filter((c) => c.args[0] === ${JSON.stringify(surface)} && c.args[1] === ${JSON.stringify(action)}).length`,
  mode: (m) => `(() => { try { sessionStorage.setItem('hqFake:collect', ${JSON.stringify(m)}); } catch (e) {} return true; })()`,
  type: (text) => `(() => { const i = document.querySelector('[data-clc="url"]'); if (!i) return false; i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
  enter: `(() => { const i = document.querySelector('[data-clc="url"]'); if (!i) return false; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return true; })()`,
  go: `(() => { WHQ.app.logic.go('cosmos', 'collect'); return true; })()`,
  goFeed: `(() => { WHQ.app.logic.go('cosmos', 'feed'); return true; })()`,
  reset: `(() => { try { sessionStorage.removeItem('hqFake:collect'); } catch (e) {} hqFake.reset(true); const L = WHQ.app.logic; L._clcBusy = false; L._clcSaving = false; L._clcSeq = 0; L._useOnce = null; const sub = Object.assign({}, L.state.sub); if (sub.cosmos === 'collect') delete sub.cosmos; L.setState({ clc: null, toasts: [], route: null, sub }); L.go('home'); return true; })()`,
});

export function makeCollectScenarios({ fresh, sleep }) {
  const pause = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const leave = (t) => t.evaluate(PAGE.reset).catch(() => {});
  const look = async (t, url) => {
    await t.evaluate(PAGE.go);
    if (!await t.waitFor(`!!${PAGE.button('url')} && !${PAGE.button('url')}.disabled`, 6000)) return 'the link box never opened: ' + (await t.evaluate(PAGE.text)).slice(0, 200);
    await t.evaluate(PAGE.type(url));
    await t.evaluate(PAGE.enter);
    if (!await t.waitFor(`${PAGE.calls('collect.scan')} >= 1`, 3000)) return 'Enter did not call hq.collect.scan';
    return null;
  };
  return {
    async 'collect-look'(t) {
      const pre = await fresh(t); if (pre) return pre;
      const out = [];
      try {
        await t.evaluate(PAGE.reset);
        await t.evaluate(PAGE.go);
        if (!await t.waitFor(`!!${VIEW}`, 6000)) return out.concat('Cosmos › Collect never showed');
        await pause(200);
        for (const m of ['collect.scan', 'collect.preview', 'collect.save']) if (await t.evaluate(PAGE.calls(m)) !== 0) out.push(m + ' was called on arrival');
        if (await t.evaluate(PAGE.marks('collect', 'open')) !== 1) out.push('arriving sent ' + await t.evaluate(PAGE.marks('collect', 'open')) + ' open marks, want 1');
        const bad = await look(t, '  https://page.example/journal/harbour  ');
        if (bad) return out.concat(bad);
        const args = await t.evaluate(PAGE.callArgs('collect.scan'));
        if (JSON.stringify(args) !== JSON.stringify([['https://page.example/journal/harbour']])) out.push('hq.collect.scan was called with ' + JSON.stringify(args) + ', want the trimmed link only');
        if (!await t.waitFor(`${PAGE.rows}.length === 3`, 4000)) return out.concat('the three rows never showed: ' + (await t.evaluate(PAGE.text)).slice(0, 240));
        if (!await t.waitFor(`${PAGE.previews} === 1`, 3000)) out.push('the one previewable picture did not get its preview');
        if (await t.evaluate(PAGE.calls('collect.preview')) !== 1) out.push('previews were asked ' + await t.evaluate(PAGE.calls('collect.preview')) + ' times, want 1 (only the row main marked)');
        const first = await t.evaluate(PAGE.rowText(ROW_ID));
        if (!/2048 × 1365 px \(from the file\)/.test(first) || !/largest size the page offers/.test(first) || !/grabs\/cdn\.page\.example\//.test(first)) out.push('the picture row does not say what main said: ' + first);
        if (!/size not told|86 KB|Cosmos keeps pictures and videos only/.test(await t.evaluate(PAGE.rowText(PROBLEM_ID)))) out.push('the AVIF row does not say why it cannot be saved');
        if (!/Not listed: 1 sound file/.test(await t.evaluate(PAGE.text))) out.push('the skipped sound file is not said');
        if (await t.evaluate(PAGE.remoteSrc) !== 0) out.push('a remote address reached an img/video src');
        if (/undefined|\[object|NaN/.test(await t.evaluate(PAGE.text))) out.push('an unresolved binding reached the Collect text');
        out.push(...t.errors());
      } finally { await leave(t); }
      return out;
    },

    async 'collect-save'(t) {
      const pre = await fresh(t); if (pre) return pre;
      const out = [];
      try {
        await t.evaluate(PAGE.reset);
        const bad = await look(t, 'https://page.example/journal/harbour');
        if (bad) return out.concat(bad);
        if (!await t.waitFor(`${PAGE.rows}.length === 3`, 4000)) return out.concat('the rows never showed');
        if (await t.evaluate(PAGE.saveOff(PROBLEM_ID)) !== true) out.push('Save is on for a row Cosmos would not keep');
        await t.evaluate(PAGE.clickSave(ROW_ID));
        if (!await t.waitFor(`${PAGE.calls('collect.save')} === 1`, 3000)) return out.concat('Save did not call hq.collect.save');
        const args = await t.evaluate(PAGE.callArgs('collect.save'));
        if (JSON.stringify(args) !== JSON.stringify([[ROW_ID]])) out.push('hq.collect.save was called with ' + JSON.stringify(args) + ', want the row id only');
        if (!await t.waitFor(`/Saved as harbour-at-dusk\\.jpg · in the Feed/.test(${PAGE.rowText(ROW_ID)})`, 3000)) out.push('the row does not say where the file went: ' + await t.evaluate(PAGE.rowText(ROW_ID)));
        if (await t.evaluate(PAGE.saveOff(ROW_ID)) !== true) out.push('a saved row can be saved again from the same Look');
        if (await t.evaluate(PAGE.marks('collect-save', 'act')) !== 1) out.push('a Save sent ' + await t.evaluate(PAGE.marks('collect-save', 'act')) + ' act marks, want 1');
        await t.evaluate(PAGE.clickSave(VIDEO_ID));
        if (!await t.waitFor(`/Saved as tide\\.mp4/.test(${PAGE.rowText(VIDEO_ID)})`, 3000)) out.push('the video row did not save');
        if (await t.evaluate(PAGE.marks('collect-save', 'act')) !== 2) out.push('two Saves sent ' + await t.evaluate(PAGE.marks('collect-save', 'act')) + ' act marks, want 2');
        out.push(...t.errors());
      } finally { await leave(t); }
      return out;
    },

    async 'collect-refused'(t) {
      const pre = await fresh(t); if (pre) return pre;
      const out = [];
      try {
        await t.evaluate(PAGE.reset);
        await t.evaluate(PAGE.mode('refuse'));
        let bad = await look(t, 'https://page.example/journal/harbour');
        if (bad) return out.concat(bad);
        if (!await t.waitFor(`${PAGE.rows}.length === 3`, 4000)) return out.concat('the rows never showed');
        await t.evaluate(PAGE.clickSave(ROW_ID));
        if (!await t.waitFor(`!!document.querySelector('[data-clc="row"][data-id="${ROW_ID}"] [data-clc="failed"]')`, 3000)) out.push('a refused Save did not say why on the row');
        else if (!/refused the request/.test(await t.evaluate(PAGE.rowText(ROW_ID)))) out.push('the refusal is not main\'s words: ' + await t.evaluate(PAGE.rowText(ROW_ID)));
        if (await t.evaluate(PAGE.marks('collect-save', 'act')) !== 0) out.push('a refused Save sent an act mark');
        await t.evaluate(PAGE.reset);
        await t.evaluate(PAGE.mode('error'));
        bad = await look(t, 'https://page.example/journal/harbour');
        if (bad) return out.concat(bad);
        if (!await t.waitFor(`!!${PAGE.button('error')}`, 3000)) return out.concat('a failed Look said nothing');
        if (!/did not respond in time/.test(await t.evaluate(PAGE.text))) out.push('a failed Look does not say what happened: ' + (await t.evaluate(PAGE.text)).slice(0, 200));
        if (await t.evaluate(`${PAGE.rows}.length`) !== 0) out.push('a failed Look still shows rows');
        out.push(...t.errors());
      } finally { await leave(t); }
      return out;
    },

    async 'collect-platform'(t) {
      const pre = await fresh(t); if (pre) return pre;
      const out = [];
      try {
        await t.evaluate(PAGE.reset);
        const bad = await look(t, 'https://www.instagram.com/p/example/');
        if (bad) return out.concat(bad);
        if (!await t.waitFor(`!!${PAGE.button('error')}`, 3000)) return out.concat('an Instagram link said nothing');
        const txt = await t.evaluate(PAGE.text);
        if (!/Instagram/.test(txt) || !/Not read here/.test(txt)) out.push('the state is not said: ' + txt.slice(0, 200));
        if (!/Find the best version/.test(txt)) out.push('the next step (the Bridge) is not said');
        if (await t.evaluate(`${PAGE.rows}.length`) !== 0) out.push('a platform link shows rows');
        out.push(...t.errors());
      } finally { await leave(t); }
      return out;
    },

    async 'collect-feed-unchanged'(t) {
      const pre = await fresh(t); if (pre) return pre;
      const out = [];
      try {
        await t.evaluate(PAGE.reset);
        await t.evaluate(PAGE.goFeed);
        if (!await t.waitFor(`!!document.querySelector('[data-cos="feed"]')`, 6000)) return out.concat('Cosmos › Feed no longer shows its own view');
        if (await t.evaluate(`!!${VIEW}`)) out.push('Collect shows on the Feed');
        const reads = await t.evaluate(PAGE.calls('cosmos.read'));
        await t.evaluate(PAGE.go);
        if (!await t.waitFor(`!!${VIEW}`, 6000)) return out.concat('Collect never showed');
        if (await t.evaluate(`!!document.querySelector('[data-cos="feed"]')`)) out.push('the Feed still shows on Collect');
        await pause(200);
        if (await t.evaluate(PAGE.calls('cosmos.read')) !== reads) out.push('opening Collect read the library');
        if (await t.evaluate(PAGE.marks('cosmos', 'open')) !== 1) out.push('the Feed open mark count is ' + await t.evaluate(PAGE.marks('cosmos', 'open')) + ', want 1 (Collect does not count as a Feed visit)');
        out.push(...t.errors());
      } finally { await leave(t); }
      return out;
    },
  };
}
