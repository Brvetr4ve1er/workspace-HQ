// SPDX-License-Identifier: MIT (browser-bridge/providers/LICENSE)
// Session storage is extension-only by default. Only the projection in snapshot()
// may cross the paired loopback connection. Nothing runs on an alarm.
const HQPages = (() => {
  const prefix = 'hq:facebook-page:';
  const api = HQFacebookPages;
  const store = chrome.storage.session;
  async function pages() {
    const entries = await store.get(null);
    return Object.entries(entries).filter(([k]) => k.startsWith(prefix)).map(([, p]) => p);
  }
  async function snapshot(cfg) {
    const rows = (await pages()).map(({ id, name, posts, readAt, readError }) => ({ id, name, posts, readAt, readError }));
    const res = await HQGuard.guardedFetch(cfg, '/social/page-snapshot', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pages: rows }),
    });
    if (!res.ok) throw new Error('Page list could not sync. Check the desktop app and pairing.');
    return { pages: rows.map(({ id, name }) => ({ id, name })) };
  }
  async function syncOne(p) {
    try {
      p.posts = await api.recent(p.id, p.token);
      p.readAt = new Date().toISOString();
      p.readError = false;
    } catch { p.readError = true; }
    await store.set({ [prefix + p.id]: p });
  }
  async function handle(msg) {
    const cfg = await socialCfg();
    if (!cfg.token) throw new Error('Pair this browser with Workspace HQ first.');
    if (msg.type === 'pages:connect') {
      const identity = await api.identify(msg.token);
      const saved = await pages();
      if (saved.length >= 30 && !saved.some((p) => p.id === identity.id)) throw new Error('This session already has 30 Pages.');
      await syncOne({ ...identity, token: msg.token, posts: [], readAt: null });
    } else if (msg.type === 'pages:remove') {
      if (!api.pageId(msg.id)) throw new Error('Invalid Page.');
      await store.remove(prefix + msg.id);
    } else if (msg.type === 'pages:refresh') {
      const all = await pages();
      for (let i = 0; i < all.length; i += 3) await Promise.all(all.slice(i, i + 3).map(syncOne));
    }
    return snapshot(cfg);
  }
  async function prepare(action) {
    if (!api.pageId(action.target) || action.op !== 'post') throw new Error('Choose a connected Page for a text post.');
    const p = (await store.get(prefix + action.target))[prefix + action.target];
    if (!p || p.name !== action.title) throw new Error('Reconnect the Page in this browser and review its name and ID.');
    return async (claimed) => {
      const current = (await store.get(prefix + action.target))[prefix + action.target];
      if (!current) return { ok: false, error: 'Page disconnected before sending.' };
      return api.publish(current, claimed);
    };
  }
  // Serialize popup actions so a delayed refresh cannot restore a disconnected Page.
  let tail = Promise.resolve();
  function run(msg) {
    const next = tail.then(() => handle(msg));
    tail = next.catch(() => {});
    return next;
  }
  return { run, prepare };
})();
