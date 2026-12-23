// MAPS HQ in its own window (dashboard/world-window.js): when it builds, what it runs, what the window may do. Fake windows and fake npm runs.
//   node --test dashboard/world-window.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const W = createRequire(import.meta.url)('./world-window.js');
const URL_ = 'http://127.0.0.1:47821/world/#k=' + 'a'.repeat(64);

function rig(t, { built = false, npm = true, results = [], onRun = () => {}, url = URL_ } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-map-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mapDir = path.join(root, 'maps-hq'), bin = path.join(root, 'bin');
  const put = (rel, text = rel) => { const f = path.join(mapDir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const f of ['index.html', 'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'src/main.tsx', 'public/a.txt', 'vendor/b.js']) put(f);
  const win32 = process.platform === 'win32';
  if (npm) {
    fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, win32 ? 'node.exe' : 'node'), '');
    const cli = path.join(...(win32 ? [bin] : [root, 'lib']), 'node_modules', 'npm', 'bin'); fs.mkdirSync(cli, { recursive: true }); fs.writeFileSync(path.join(cli, 'npm-cli.js'), '');
  }
  if (built) { put('dist/index.html'); put('dist/.hq-build', W.sourceHash(mapDir)); }
  const windows = [], runs = [], external = [], marks = [];
  class FakeWindow extends EventEmitter {
    constructor(opts) {
      super(); this.opts = opts; this.urls = []; this.dead = false; this.focused = 0; this.menu = true; windows.push(this);
      this.webContents = Object.assign(new EventEmitter(), { session: { setPermissionRequestHandler: (f) => { this.permission = f; } }, setWindowOpenHandler: (f) => { this.opener = f; }, reload: () => { this.reloads = (this.reloads || 0) + 1; } });
    }
    isDestroyed() { return this.dead; } isMinimized() { return false; } show() {} focus() { this.focused++; } removeMenu() { this.menu = false; }
    loadURL(u) { this.urls.push(u); return Promise.resolve(); }
    close() { this.dead = true; this.emit('closed'); }
  }
  const spawn = (file, args, opts) => {
    const step = args.slice(1).join(' '); runs.push({ file, step, opts });
    const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} });
    setImmediate(() => {
      const code = results.length ? results.shift() : 0;
      if (code === 0 && step.startsWith('ci')) fs.mkdirSync(path.join(mapDir, 'node_modules'), { recursive: true });
      if (code === 0 && step === 'run build') put('dist/index.html', 'new');
      onRun(step); c.stdout.emit('data', 'output of ' + step); c.emit('close', code);
    });
    return c;
  };
  const w = W.create({ BrowserWindow: FakeWindow, worldUrl: () => url, mapDir, logFile: path.join(root, 'data', 'world', 'build.log'), shell: { openExternal: async (u) => { external.push(u); } }, mark: () => marks.push(1), env: { PATH: bin, NODE_ENV: 'production', ELECTRON_RUN_AS_NODE: '1' }, spawn });
  return { w, windows, runs, external, marks, put, mapDir, root, log: () => fs.readFileSync(path.join(root, 'data', 'world', 'build.log'), 'utf8') };
}
const last = (win) => decodeURIComponent(win.urls[win.urls.length - 1]);

test('a built map opens at once with its key, in a window with no preload and no app menu; a second press reuses it', (t) => {
  const r = rig(t, { built: true });
  assert.deepEqual(r.w.open(), { state: 'opened' });
  assert.deepEqual(r.w.open(), { state: 'opened' });
  assert.equal(r.windows.length, 1); assert.equal(r.runs.length, 0); assert.equal(r.marks.length, 2);
  const win = r.windows[0], p = win.opts.webPreferences;
  assert.deepEqual(win.urls, [URL_]);
  assert.equal(p.preload, undefined); assert.equal(p.sandbox, true); assert.equal(p.contextIsolation, true); assert.equal(p.nodeIntegration, false);
  assert.equal(win.menu, false, 'Ctrl+R must not reach the app menu (Scan now)');
  win.close(); r.w.open(); assert.equal(r.windows.length, 2);
});

test('after a fresh pull: installs, builds, then shows the map by itself; the next press builds nothing', async (t) => {
  const r = rig(t);
  assert.deepEqual(r.w.open(), { state: 'building' });
  assert.deepEqual(r.w.open(), { state: 'building' }, 'a second press joins the same build');
  assert.match(last(r.windows[0]), /Getting the map ready/);
  await r.w._done();
  assert.deepEqual(r.runs.map((x) => x.step), ['ci --no-audit --no-fund', 'run build']);
  for (const x of r.runs) { assert.equal(x.opts.shell, false); assert.equal(x.opts.cwd, r.mapDir); assert.equal(x.opts.env.NODE_ENV, undefined); assert.equal(x.opts.env.ELECTRON_RUN_AS_NODE, undefined); }
  assert.equal(last(r.windows[0]), URL_); assert.equal(r.marks.length, 1);
  r.windows[0].close();
  assert.deepEqual(r.w.open(), { state: 'opened' }); assert.equal(r.runs.length, 2);
});

test('a pull that changes only the source rebuilds without installing; a changed lockfile installs again', async (t) => {
  const r = rig(t);
  r.w.open(); await r.w._done(); r.windows[0].close();
  r.put('src/main.tsx', 'changed'); r.w.open(); await r.w._done(); r.windows[1].close();
  assert.deepEqual(r.runs.map((x) => x.step).slice(2), ['run build']);
  r.put('package-lock.json', 'changed'); r.w.open(); await r.w._done();
  assert.deepEqual(r.runs.map((x) => x.step).slice(3), ['ci --no-audit --no-fund', 'run build']);
});

test('failures say what to do, keep the output, and are retried by the next press; an older map is shown instead', async (t) => {
  const a = rig(t, { results: [1] });
  a.w.open(); await a.w._done();
  assert.match(last(a.windows[0]), /could not be downloaded/); assert.match(a.log(), /output of ci/); assert.equal(a.marks.length, 0);
  assert.deepEqual(a.w.open(), { state: 'building' }); await a.w._done();
  assert.equal(last(a.windows[0]), URL_);

  const b = rig(t, { npm: false });
  b.w.open(); await b.w._done();
  assert.match(last(b.windows[0]), /needs Node\.js/); assert.equal(b.runs.length, 0);

  const c = rig(t, { built: true, results: [0, 1] });
  c.put('src/main.tsx', 'changed'); c.w.open(); await c.w._done();
  assert.equal(last(c.windows[0]), URL_);
});

test('closing the window during a build is fine; no key means failed and no window', async (t) => {
  const r = rig(t); r.w.open(); r.windows[0].close(); await r.w._done();
  assert.equal(r.windows.length, 1); assert.deepEqual(r.w.open(), { state: 'opened' });
  const n = rig(t, { url: null }); assert.deepEqual(n.w.open(), { state: 'failed' }); assert.equal(n.windows.length, 0);
});

test('the window stays on the map: https goes to the browser, everything else is refused; Ctrl+R reloads the map; a dead bridge is said', (t) => {
  const r = rig(t, { built: true }); r.w.open();
  const win = r.windows[0], wc = win.webContents;
  const go = (url) => { let stopped = false; wc.emit('will-navigate', { preventDefault: () => { stopped = true; } }, url); return stopped; };
  assert.equal(go('http://127.0.0.1:47821/world/#p=x'), false);
  for (const u of ['http://127.0.0.1:47821/health', 'http://127.0.0.1:1/world/', 'file:///C:/x', 'javascript:1', 'https://example.com/a']) assert.equal(go(u), true, u);
  assert.deepEqual(win.opener({ url: 'https://example.com/b' }), { action: 'deny' });
  assert.deepEqual(win.opener({ url: 'file:///C:/x.exe' }), { action: 'deny' });
  assert.deepEqual(r.external, ['https://example.com/a', 'https://example.com/b']);
  let allowed = null; win.permission(null, 'geolocation', (x) => { allowed = x; }); assert.equal(allowed, false);
  wc.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'r', control: true }); assert.equal(win.reloads, 1);
  wc.emit('did-fail-load', {}, -3, '', URL_, true); assert.equal(last(win), URL_);
  wc.emit('did-fail-load', {}, -102, '', URL_, true); assert.match(last(win), /did not answer/);
});

test('findNpm: absolute PATH entries only, Windows layout and quotes', () => {
  const files = new Set(['C:\\Program Files\\nodejs\\node.exe', 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js', '.\\node.exe']);
  const fsApi = { statSync: (f) => { if (!files.has(f)) throw new Error('no'); return { isFile: () => true }; } };
  assert.deepEqual(W.findNpm({ env: { Path: '.;;"C:\\Program Files\\nodejs"' }, platform: 'win32', fsApi }), { node: 'C:\\Program Files\\nodejs\\node.exe', cli: 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js' });
  assert.equal(W.findNpm({ env: { PATH: '.' }, platform: 'win32', fsApi }), null);
});

test('IPC: only the main window may open the map; quitting stops a running build', async () => {
  let handler, quit;
  W.init({ ipcMain: { handle: (ch, f) => { assert.equal(ch, 'hq:world:open'); handler = f; } }, app: { on: (e, f) => { assert.equal(e, 'before-quit'); quit = f; } }, getWin: () => null, BrowserWindow: class { constructor() { assert.fail('no window'); } }, worldUrl: () => URL_, mapDir: '/nowhere', logFile: '/nowhere/x' });
  assert.deepEqual(await handler({ sender: {} }), { state: 'refused' });
  quit();
});
