// SPDX-License-Identifier: MIT (browser-bridge/providers/LICENSE)
// Runs only in the extension popup. The Page token never enters the desktop UI.
(() => {
  const token = document.getElementById('page-token');
  const status = document.getElementById('pages-status');
  const list = document.getElementById('pages-list');
  const connect = document.getElementById('pages-connect');
  const refresh = document.getElementById('pages-refresh');
  async function run(msg) {
    connect.disabled = refresh.disabled = true;
    status.textContent = 'Checking Pages…';
    try {
      const result = await chrome.runtime.sendMessage(msg);
      if (!result?.pages) throw new Error(result?.error || 'Could not reach the extension.');
      list.replaceChildren();
      for (const page of result.pages) {
        const row = document.createElement('div');
        const remove = document.createElement('button');
        remove.type = 'button'; remove.className = 'mini'; remove.textContent = 'Disconnect';
        remove.addEventListener('click', () => run({ type: 'pages:remove', id: page.id }));
        row.append(page.name + ' · ' + page.id + ' ', remove);
        list.append(row);
      }
      status.textContent = result.pages.length ? 'Synced to Projects in Workspace HQ.' : 'No Pages connected in this browser session.';
    } catch (e) { status.textContent = e.message; }
    finally { connect.disabled = refresh.disabled = false; }
  }
  connect.addEventListener('click', () => {
    const value = token.value.trim();
    token.value = '';
    run({ type: 'pages:connect', token: value });
  });
  refresh.addEventListener('click', () => run({ type: 'pages:refresh' }));
  document.getElementById('pages-panel').addEventListener('toggle', (event) => {
    if (event.currentTarget.open) run({ type: 'pages:list' });
  });
})();
