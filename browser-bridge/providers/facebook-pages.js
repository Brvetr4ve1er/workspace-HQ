// SPDX-License-Identifier: MIT
// The Graph adapter only accepts a Page access token and a numeric destination.
// No browser session, cookies, SDK, or database required.
(function (root) {
  'use strict';
  const base = 'https://graph.facebook.com/v27.0/';
  const pageId = (id) => typeof id === 'string' && /^[1-9]\d{0,29}$/.test(id);

  async function request(path, token, form, fetcher) {
    let response, body;
    try {
      response = await fetcher(base + path, {
        method: form ? 'POST' : 'GET', credentials: 'omit', redirect: 'error',
        headers: { Authorization: 'Bearer ' + token }, body: form,
        signal: AbortSignal.timeout(15000),
      });
      body = await response.json();
    } catch {
      throw new Error(form ? 'outcome unknown' : 'Meta could not be reached.');
    }
    if (!response.ok || body?.error) {
      if (form && (response.status >= 500 || response.status === 408)) throw new Error('outcome unknown');
      const code = body?.error?.code;
      if (code === 190) throw new Error('Page token expired or revoked. Connect the Page again.');
      if (response.status === 429 || [4, 17, 32, 613].includes(code)) throw new Error('Meta rate limit reached. Try later.');
      throw new Error('Meta refused the request. Check the Page token, Page task and app permissions.');
    }
    return body;
  }

  async function identify(token, fetcher = fetch) {
    if (typeof token !== 'string' || !token || token.length > 4096 || /\s/.test(token)) throw new Error('Enter a Page access token.');
    const page = await request('me?fields=id,name,category', token, undefined, fetcher);
    if (!pageId(page?.id) || !page.name || !page.category) throw new Error('Choose a Page access token in Meta.');
    return { id: page.id, name: String(page.name).slice(0,160) };
  }

  async function recent(id, token, fetcher = fetch) {
    if (!pageId(id)) throw new Error('Invalid Facebook Page ID.');
    const result = await request(id + '/published_posts?fields=id,message,created_time&limit=5', token, undefined, fetcher);
    if (!Array.isArray(result?.data)) throw new Error('Meta returned an unreadable list of posts.');
    return result.data.slice(0,5).map((p) => ({
      id: String(p.id || '').slice(0,80), text: String(p.message || '').slice(0,500), at: String(p.created_time || '').slice(0,40),
    }));
  }

  async function publish(page, action, fetcher = fetch) {
    if (!pageId(page?.id) || action.platform !== 'facebook-page' || action.op !== 'post' ||
        action.target !== page.id || action.title !== page.name || typeof action.text !== 'string' ||
        !action.text.trim() || action.text.length > 3000) return { ok: false, error: 'Page or draft changed. Review the destination again.' };
    try {
      const result = await request(page.id + '/feed', page.token, new URLSearchParams({ message: action.text }), fetcher);
      if (typeof result?.id !== 'string' || !/^\d+(?:_\d+)?$/.test(result.id)) throw new Error('outcome unknown');
      return { ok: true, uri: result.id, url: 'https://www.facebook.com/' + result.id };
    } catch (e) {
      if (e.message === 'outcome unknown') return { ok: false, uncertain: true, error: 'Check the Page before retrying. Meta did not confirm delivery.' };
      return { ok: false, error: e.message };
    }
  }
  const provider = Object.freeze({ pageId, identify, recent, publish });
  if (typeof module !== 'undefined' && module.exports) module.exports = provider;
  else root.HQFacebookPages = provider;
})(globalThis);
