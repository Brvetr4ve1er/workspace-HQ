// MAPS HQ from inside the app (IPC-CONTRACT hq:world:open): one click opens the map in its own app window, built first when it needs to be.
//
//   create({ BrowserWindow, worldUrl, mapDir, logFile, shell?, icon?, mark?, env?, platform?, spawn?, fsApi?, log? })
//     -> { open() → { state }, stop(), _done() }
//          state: 'opened' (the map is on screen or loading) · 'building' (the window shows a "getting ready" page) · 'failed' (no map key)
//   init({ ipcMain, app, ...create deps }) registers hq:world:open (main window only, main-gate.js) and stops a running build on quit
//
// The map is the built page the local bridge already serves under /world/ (world-routes.js). It gets NO preload and its own storage, so nothing on
// that page can reach window.hq; it talks to the app only through the bridge's own keyed routes, exactly as it does in a browser. The window never
// leaves /world/: an https link goes to the owner's browser, anything else is refused.
//
// Build: maps-hq/dist is gitignored, so a pull brings new source and an old (or no) map. dist/.hq-build holds a hash of every input; when it differs
// the click runs `npm ci` (only when package-lock.json changed since the last one) and `npm run build` in maps-hq, as node.exe + npm-cli.js with an
// argument list, never a shell. A failed build falls back to the map that is already there; the output goes to logFile.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const childProcess = require('node:child_process');
const { fromMain } = require('./main-gate');

const CHANNEL = 'hq:world:open';
const INPUTS = ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'src', 'public', 'vendor'];
const INSTALL_MS = 10 * 60e3;
const BUILD_MS = 5 * 60e3;
const LOG_MAX = 256 * 1024;

const PAGES = {
  building: ['Getting the map ready', 'WorkspaceHQ is building MAPS HQ on this PC. The first time downloads its parts and can take a few minutes; after that it only happens when an update changes the map.'],
  'no-node': ['The map needs Node.js', 'WorkspaceHQ could not find Node.js with npm on this PC. Install Node.js 22 or newer from nodejs.org, restart WorkspaceHQ, then press MAPS HQ again.'],
  install: ['The map could not be downloaded', 'Installing the map’s parts failed. Check the internet connection, then press MAPS HQ again. The details are in data\\world\\build.log.'],
  build: ['The map could not be built', 'Press MAPS HQ again to retry. The details are in data\\world\\build.log.'],
  bridge: ['The map did not answer', 'WorkspaceHQ serves the map itself on 127.0.0.1:47821 and that did not answer. Restart WorkspaceHQ, then press MAPS HQ again.'],
};
// fixed text only: nothing from a build, a path or an error is ever put in the page
function pageUrl(kind) {
  const [title, text] = PAGES[kind];
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>MAPS HQ</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0d0d0f;color:#e9e4d8;font:15px/1.55 system-ui,sans-serif}main{max-width:460px;padding:24px}h1{font-size:22px;font-weight:600;margin:0 0 10px}p{margin:0;color:#a9a396}
i{display:${kind === 'building' ? 'block' : 'none'};height:3px;margin-top:22px;background:linear-gradient(90deg,transparent,#d9a441,transparent) 0/40% 100% no-repeat #26241f;animation:m 1.4s linear infinite}@keyframes m{from{background-position:-70% 0}to{background-position:170% 0}}@media (prefers-reduced-motion:reduce){i{animation:none}}</style>
<main role="status"><h1>${title}</h1><p>${text}</p><i></i></main>`;
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

/** sha256 over the name and bytes of every build input, or null when the source is not there. */
function sourceHash(mapDir, fsApi = fs) {
  const h = crypto.createHash('sha256');
  const add = (rel) => {
    const full = path.join(mapDir, rel);
    const st = fsApi.lstatSync(full);
    if (st.isDirectory()) { for (const n of fsApi.readdirSync(full).sort()) add(rel + '/' + n); return; }
    if (st.isFile()) h.update(rel + '\0' + st.size + '\0').update(fsApi.readFileSync(full));
  };
  try { for (const rel of INPUTS) add(rel); } catch { return null; }
  return h.digest('hex');
}

/** node and npm's own script, from absolute PATH entries only. null when either is missing. */
function findNpm({ env, platform, fsApi = fs }) {
  const win = platform === 'win32', p = win ? path.win32 : path.posix;
  const raw = Object.entries(env).find(([k]) => k.toLowerCase() === 'path');
  const dirs = String((raw && raw[1]) || '').split(win ? ';' : ':').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => d && p.isAbsolute(d));
  const isFile = (f) => { try { return fsApi.statSync(f).isFile(); } catch { return false; } };
  const node = dirs.map((d) => p.join(d, win ? 'node.exe' : 'node')).find(isFile);
  const cli = dirs.map((d) => p.join(d, ...(win ? [] : ['..', 'lib']), 'node_modules', 'npm', 'bin', 'npm-cli.js')).find(isFile);
  return node && cli ? { node, cli } : null;
}

function create({ BrowserWindow, worldUrl, mapDir, logFile, shell, icon, mark = () => {}, env = process.env, platform = process.platform,
  spawn = childProcess.spawn, fsApi = fs, log = () => {} } = {}) {
  const dist = path.join(mapDir, 'dist');
  const buildStamp = path.join(dist, '.hq-build');
  const lockStamp = path.join(mapDir, 'node_modules', '.hq-lock');
  let mapWin = null, showing = null, building = null, child = null, stopped = false;

  const alive = () => !!mapWin && !mapWin.isDestroyed();
  const read = (f) => { try { return fsApi.readFileSync(f, 'utf8').trim(); } catch { return null; } };
  const hasMap = () => fsApi.existsSync(path.join(dist, 'index.html'));

  // ---- the window ------------------------------------------------------------------------------------
  const inMap = (url) => { try { const u = new URL(url), home = new URL(worldUrl()); return u.origin === home.origin && u.pathname.startsWith('/world/'); } catch { return false; } };
  function outside(url) {
    let u;
    try { u = new URL(url); } catch { return; }
    if (u.protocol === 'https:' && shell) Promise.resolve(shell.openExternal(u.href)).catch(() => {});
  }
  function ensureWindow() {
    if (alive()) { if (mapWin.isMinimized()) mapWin.restore(); mapWin.show(); mapWin.focus(); return; }
    const w = mapWin = new BrowserWindow({
      width: 1360, height: 860, minWidth: 420, minHeight: 480, title: 'MAPS HQ', backgroundColor: '#0d0d0f', icon,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'persist:maps-hq' },
    });
    w.removeMenu();   // the app menu's Ctrl+R is "Scan now" (it spends Claude quota): on the map, Ctrl+R and F5 reload the map
    const wc = w.webContents;
    wc.session.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
    const stay = (event, url) => { if (inMap(url)) return; event.preventDefault(); outside(url); };
    wc.on('will-navigate', stay);
    wc.on('will-redirect', stay);
    wc.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || showing !== 'map') return;
      if (input.key === 'F5' || ((input.control || input.meta) && String(input.key).toLowerCase() === 'r')) { event.preventDefault(); wc.reload(); }
    });
    wc.on('did-fail-load', (_e, code, _text, _url, isMainFrame) => { if (isMainFrame && code !== -3 && showing === 'map') showPage('bridge'); });
    w.on('closed', () => { if (mapWin === w) { mapWin = null; showing = null; } });
  }
  function load(kind, url) {
    if (!alive()) return;
    showing = kind;
    Promise.resolve(mapWin.loadURL(url)).catch(() => { /* did-fail-load says it */ });
  }
  const showPage = (kind) => load(kind, pageUrl(kind));
  function showMap() {
    const url = worldUrl();
    if (url) load('map', url);
  }

  // ---- the build -------------------------------------------------------------------------------------
  function run(npm, args, ms) {
    return new Promise((resolve) => {
      let out = '', done = false, timer = null;
      const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); child = null; resolve({ ok, out }); };
      const childEnv = { ...env, NO_COLOR: '1' };
      delete childEnv.ELECTRON_RUN_AS_NODE; delete childEnv.NODE_OPTIONS; delete childEnv.NODE_ENV;   // NODE_ENV=production would skip the build tools
      try { child = spawn(npm.node, [npm.cli, ...args], { cwd: mapDir, env: childEnv, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { out = String(e && e.message); finish(false); return; }
      const add = (b) => { out = (out + b).slice(-LOG_MAX); };
      child.stdout.on('data', add); child.stderr.on('data', add);
      child.on('error', (e) => { add(String(e && e.message)); finish(false); });
      child.on('close', (code) => finish(code === 0));
      timer = setTimeout(() => { add('\n[stopped: took too long]'); killChild(); finish(false); }, ms);
    });
  }
  function killChild() {
    if (!child || !child.pid) return;
    try {
      if (platform === 'win32') childProcess.spawnSync('taskkill', ['/pid', String(child.pid), '/f', '/t'], { windowsHide: true, timeout: 5000 });
      else child.kill('SIGKILL');
    } catch { /* already gone */ }
  }
  function keepLog(text) {
    try { fsApi.mkdirSync(path.dirname(logFile), { recursive: true }); fsApi.writeFileSync(logFile, text); } catch { /* the window still says it failed */ }
  }
  async function build(hash) {   // → null when built, else the page that says why not
    const npm = findNpm({ env, platform, fsApi });
    if (!npm) return 'no-node';
    const lock = crypto.createHash('sha256').update(fsApi.readFileSync(path.join(mapDir, 'package-lock.json'))).digest('hex');
    let text = '';
    if (read(lockStamp) !== lock) {
      const r = await run(npm, ['ci', '--no-audit', '--no-fund'], INSTALL_MS);
      text = '> npm ci\n' + r.out;
      if (!r.ok) { keepLog(text); return 'install'; }
      fsApi.writeFileSync(lockStamp, lock + '\n');
    }
    if (stopped) return 'build';
    const r = await run(npm, ['run', 'build'], BUILD_MS);
    keepLog(text + '\n> npm run build\n' + r.out);
    if (!r.ok || !hasMap()) return 'build';
    fsApi.writeFileSync(buildStamp, hash + '\n');
    return null;
  }

  function open() {
    if (!worldUrl()) return { state: 'failed' };
    ensureWindow();
    if (building) { if (showing !== 'building') showPage('building'); return { state: 'building' }; }
    if (showing === 'map') { mark(); return { state: 'opened' }; }
    const hash = sourceHash(mapDir, fsApi);
    if (hasMap() && (hash === null || read(buildStamp) === hash)) { showMap(); mark(); return { state: 'opened' }; }
    showPage('building');
    building = build(hash).catch((e) => { keepLog(String(e && e.stack)); return 'build'; }).then((failed) => {
      building = null;
      if (failed) log('[maps-hq] not built: ' + failed);
      if (stopped || !alive()) return;
      if (failed && !hasMap()) { showPage(failed); return; }
      showMap(); mark();
    });
    return { state: 'building' };
  }
  function stop() { stopped = true; killChild(); }
  return { open, stop, _done: () => building || Promise.resolve() };
}

function init({ ipcMain, app, getWin, ...deps } = {}) {
  const w = create(deps);
  ipcMain.handle(CHANNEL, (event) => (fromMain(event, getWin) ? w.open() : { state: 'refused' }));
  if (app && typeof app.on === 'function') app.on('before-quit', () => w.stop());
  return w;
}

module.exports = { create, init, sourceHash, findNpm, pageUrl, CHANNEL, INPUTS };
