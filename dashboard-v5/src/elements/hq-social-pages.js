// SPDX-License-Identifier: MIT (browser-bridge/providers/LICENSE)
class SocialPages extends HTMLElement {
  constructor() {
    super();
    const panel = this.attachShadow({ mode: 'open' });
    // Only static markup goes through innerHTML; all provider text uses textContent.
    panel.innerHTML = `<style>
      :host{display:block;color:var(--text);font:14px/1.5 var(--ui,system-ui)}
      section{background:var(--card);border:1px solid var(--frame);border-radius:12px;padding:16px}
      header,.controls{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      h2,h3{margin:0;font-size:16px}h3{font-size:13px}button,select,textarea{font:inherit;color:inherit;background:var(--ink);border:1px solid var(--frame);border-radius:7px;padding:6px 10px}
      button{cursor:pointer}button:disabled{opacity:.55;cursor:default}select,textarea{display:block;margin:4px 0 10px;max-width:100%;box-sizing:border-box}
      textarea{width:100%;resize:vertical}form{margin-top:12px}p{color:var(--muted);margin:6px 0}ul{padding-inline-start:20px;margin:6px 0 12px}
      [role=status]{min-height:1.5em}li{overflow-wrap:anywhere;white-space:pre-wrap}
    </style><section aria-label="Facebook Pages">
      <header><h2>Facebook Pages</h2><button id="reload" type="button">Reload from browser snapshot</button></header>
      <p id="summary"></p><form hidden>
        <label>Destination Page<select id="page" required></select></label>
        <h3>Recent published posts</h3><p id="read"></p><ul id="posts"></ul>
        <label>Text post<textarea rows="3" maxlength="3000" required></textarea></label>
        <button type="submit">Stage for approval</button>
      </form><p role="status" aria-live="polite"></p>
      <div id="queue" hidden><h3>Recent Page drafts and deliveries</h3><ul id="history"></ul></div>
    </section>`;
    this.el = (selector) => panel.querySelector(selector);
    this.el('#reload').onclick = () => this.refresh();
    this.el('#page').onchange = () => {
      this.rememberText();
      this.selectPage();
    };
    this.drafts = new Map();
    this.el('form').onsubmit = (event) => { event.preventDefault(); this.stage(); };
  }
  connectedCallback() { this.refresh(); }
  async refresh() {
    const api = window.hq?.socialPages;
    if (!api) {
      this.el('#reload').disabled = true;
      this.el('#summary').textContent = 'Open the desktop app to connect Facebook Pages.';
      return;
    }
    const generation = this.generation = (this.generation || 0) + 1;
    try {
      const data = await api.read();
      if (generation !== this.generation || !this.isConnected) return;
      if (data.error) throw new Error(data.error);
      this.pages = data.pages;
      const select = this.el('#page');
      const previous = select.value;
      this.rememberText();
      select.replaceChildren(...this.pages.map((p) => new Option(p.name + ' · ' + p.id, p.id)));
      if (this.pages.some((p) => p.id === previous)) select.value = previous;
      this.selectPage();
      this.el('form').hidden = !this.pages.length;
      this.el('#summary').textContent = this.pages.length
        ? 'Last browser sync ' + new Date(data.updated).toLocaleString()
        : 'Pair the WorkspaceHQ Bridge, then open Facebook Pages in the extension and connect a Page.';
      this.el('#queue').hidden = !data.drafts.length;
      this.rows('#history', data.drafts.map((draft) => draft.page + ' · ' + draft.target + ' · ' + draft.status + ' — ' + draft.text));
    } catch (e) { this.el('form').hidden = true; this.el('[role=status]').textContent = e.message; }
  }
  rememberText() {
    if (this.selected) this.drafts.set(this.selected, this.el('textarea').value);
  }
  selectPage() {
    this.selected = this.el('#page').value;
    this.el('textarea').value = this.drafts.get(this.selected) || '';
    this.renderPosts();
  }
  rows(id, strings) {
    this.el(id).replaceChildren(...strings.map((s) => { const li = document.createElement('li'); li.textContent = s; return li; }));
  }
  renderPosts() {
    const page = this.pages?.find((p) => p.id === this.el('#page').value);
    if (!page) return;
    this.el('#read').textContent = page.readError ? 'Latest read failed. Check the Page token and refresh in the extension.'
      : page.posts.length ? '' : 'No recent published posts returned.';
    this.rows('#posts', page.posts.map((p) => (p.at ? p.at.slice(0,10) + ' · ' : '') + (p.text || 'Media post')));
  }
  async stage() {
    const button = this.el('button[type=submit]');
    if (button.disabled) return;
    const input = this.el('textarea'), select = this.el('#page');
    const text = input.value, target = select.value;
    if (!text.trim() || !target) return;
    button.disabled = input.disabled = select.disabled = true;
    try {
      const result = await window.hq.socialPages.stage(target, text);
      if (!result.ok) throw new Error(result.error || 'Could not stage this post.');
      input.value = '';
      this.el('[role=status]').textContent = 'Staged. Review the Page and text in the Bridge popup to publish.';
      await this.refresh();
    } catch (e) { this.el('[role=status]').textContent = e.message; }
    finally { button.disabled = input.disabled = select.disabled = false; }
  }
}
customElements.define('hq-social-pages', SocialPages);
