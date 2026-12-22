// Machine live probe — main side. System › Machine used to show only what the last scan measured, while the scan itself was loading the PC.
// This is ONE cheap read (no folder sizing): available memory, commit charge, uptime, restart pending, the NVIDIA temperature when nvidia-smi exists.
// IPC-CONTRACT row: hq:machine-live:read (invoke, MAIN WINDOW ONLY).
//   read({ force? }) → { ok:true, sample, recent:[sample], fresh:boolean }  |  { error }
//   sample = { at (ISO), availMB, commitPct, totalMB, uptimeHrs, rebootPending, gpuTempC }   numbers or null, nothing else; no path, name or process
//   - the answer is reused for 60 s (a second open of System does not run a second probe); `force` (Re-examine) skips that
//   - at most one probe runs at a time; a failed probe answers { error } and keeps the last good sample
//   - the last 4 samples are written to data/machine-live.json (gitignored, this file is its ONLY writer) so the Brief's memory row can ask
//     "do two readings agree" without a second channel (dashboard/brief-sources.js reads it; CONTRACT "data/machine-live.json")
//   init({ ipcMain, getWin, dataDir, run?, fsMod?, gate?, now?, setIntervalFn? }) → { read, recent, start, stop }
//   start() probes once shortly after the app is up and then every 15 minutes, but a tick is skipped when the main window has been hidden for
//   more than 10 minutes (it never wakes a PC that nobody is looking at). The probe is one PowerShell call with no window.
const fs = require('fs');
const path = require('path');

const FILE = 'machine-live.json';
const KEEP = 4;
const TTL_MS = 60 * 1000;
const EVERY_MS = 15 * 60 * 1000;
const HIDDEN_LIMIT_MS = 10 * 60 * 1000;
const PROBE_TIMEOUT_MS = 25 * 1000;

// One call. Every probe degrades to null instead of failing the whole read.
const SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  '$p = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory | Select-Object -First 1',
  '$os = Get-CimInstance Win32_OperatingSystem',
  "$rb = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')",
  '$up = $null; if ($os -and $os.LastBootUpTime) { $up = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1) }',
  '$t = $null; $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue',
  'if ($smi) { $l = & $smi.Source --query-gpu=temperature.gpu --format=csv,noheader,nounits 2>$null | Select-Object -First 1; $v = 0.0; if ($l -and [double]::TryParse(($l -replace "[^\\d\\.]", ""), [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$v)) { $t = $v } }',
  '[PSCustomObject]@{ availMB = $(if ($p) { [double]$p.AvailableMBytes } else { $null }); commitPct = $(if ($p) { [double]$p.PercentCommittedBytesInUse } else { $null }); totalMB = $(if ($os) { [math]::Round([double]$os.TotalVisibleMemorySize / 1024) } else { $null }); uptimeHrs = $up; rebootPending = $rb; gpuTempC = $t } | ConvertTo-Json -Compress',
].join('\n');

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** The probe's stdout as one sample, or null when it is not a usable answer. Only these seven fields are kept. */
function parseProbe(stdout, nowMs = Date.now()) {
  let o;
  try { o = JSON.parse(String(stdout || '').trim()); } catch { return null; }
  if (!isObj(o)) return null;
  const availMB = num(o.availMB);
  if (availMB === null || availMB < 0) return null;   // memory is what this probe is for: without it there is no sample
  const commit = num(o.commitPct);
  return {
    at: new Date(nowMs).toISOString(), availMB: Math.round(availMB), commitPct: commit === null ? null : Math.round(commit),
    totalMB: num(o.totalMB) === null ? null : Math.round(o.totalMB), uptimeHrs: num(o.uptimeHrs), rebootPending: typeof o.rebootPending === 'boolean' ? o.rebootPending : null,
    gpuTempC: num(o.gpuTempC),
  };
}

/** A sample as the Brief and the screen judge memory: critical = under 1 GB available or commit over 90 %. */
function memoryCritical(s) { return !!s && ((num(s.availMB) !== null && s.availMB < 1024) || (num(s.commitPct) !== null && s.commitPct > 90)); }

function realRun() {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const { spawn } = require('child_process');
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const t = setTimeout(() => { try { child.kill(); } catch { /* gone */ } end({ error: 'the live probe timed out' }); }, PROBE_TIMEOUT_MS);
      if (t.unref) t.unref();
      child.stdout.on('data', (d) => { if (out.length < 8192) out += d; });
      child.on('error', (e) => { clearTimeout(t); end({ error: 'the live probe did not start — ' + ((e && e.message) || e) }); });
      child.on('close', () => { clearTimeout(t); end({ stdout: out }); });
    } catch (e) { end({ error: 'the live probe did not start — ' + ((e && e.message) || e) }); }
  });
}

function create({ dataDir, run = realRun, fsMod = fs, now = Date.now } = {}) {
  const file = dataDir ? path.join(dataDir, FILE) : null;
  const clock = () => { try { const t = now(); const ms = t instanceof Date ? t.getTime() : Number(t); return Number.isFinite(ms) ? ms : Date.now(); } catch { return Date.now(); } };
  let samples = [];
  let lastAt = -Infinity;
  let inflight = null;

  // the file is a convenience for the Brief: restore what it holds so a restart does not forget the last readings
  if (file) {
    try {
      const j = JSON.parse(fsMod.readFileSync(file, 'utf8'));
      if (isObj(j) && Array.isArray(j.samples)) samples = j.samples.filter((s) => isObj(s) && typeof s.at === 'string' && num(s.availMB) !== null).slice(-KEEP);
    } catch { /* absent or damaged: start empty */ }
  }

  function persist() {
    if (!file) return;
    try {
      fsMod.mkdirSync(dataDir, { recursive: true });
      const tmp = file + '.tmp';
      fsMod.writeFileSync(tmp, JSON.stringify({ v: 1, samples }));
      fsMod.renameSync(tmp, file);
    } catch { /* the screen still works; the Brief just has fewer readings */ }
  }

  async function probe() {
    let r;
    try { r = await run(); } catch (e) { r = { error: (e && e.message) || String(e) }; }
    if (!r || r.error) return { error: String((r && r.error) || 'the live probe gave no answer') };
    const s = parseProbe(r.stdout, clock());
    if (!s) return { error: 'the live probe gave an answer that could not be read' };
    samples = samples.concat([s]).slice(-KEEP);
    lastAt = clock();
    persist();
    return { ok: true, sample: s, recent: samples.slice().reverse(), fresh: true };
  }

  async function read({ force = false } = {}) {
    try {
      const t = clock();
      if (!force && samples.length && t - lastAt < TTL_MS) return { ok: true, sample: samples[samples.length - 1], recent: samples.slice().reverse(), fresh: false };
      if (inflight) return await inflight;
      inflight = probe().finally(() => { inflight = null; });
      const r = await inflight;
      if (r.error && samples.length) return { ...r, sample: samples[samples.length - 1], recent: samples.slice().reverse() };   // the error is said, the last good reading stays visible
      return r;
    } catch (e) { return { error: 'the live probe failed — ' + ((e && e.message) || e) }; }
  }

  return { read, recent: () => samples.slice().reverse(), _clear() { samples = []; lastAt = -Infinity; } };
}

function init({ ipcMain, getWin, dataDir, run, fsMod, gate = require('./main-gate').fromMain, now = Date.now, setIntervalFn = setInterval, clearIntervalFn = clearInterval, setTimeoutFn = setTimeout } = {}) {
  const live = create({ dataDir, run, fsMod, now });
  if (ipcMain && typeof ipcMain.handle === 'function') {
    ipcMain.handle('hq:machine-live:read', async (event, arg) => {
      if (!gate(event, getWin)) return { error: 'Not allowed from this window' };
      return live.read({ force: isObj(arg) && arg.force === true });
    });
  }
  // the window counts as "being looked at" while it is visible; hidden for more than 10 minutes means no tick
  let lastSeen = now();
  const watched = () => {
    try {
      const w = typeof getWin === 'function' ? getWin() : null;
      if (w && !(typeof w.isDestroyed === 'function' && w.isDestroyed()) && w.isVisible() && !w.isMinimized()) { lastSeen = now(); return true; }
    } catch { /* treat as hidden */ }
    return now() - lastSeen < HIDDEN_LIMIT_MS;
  };
  let timer = null, first = null;
  function tick() { if (watched()) live.read().catch(() => {}); }
  function start() {
    if (timer) return;
    first = setTimeoutFn(tick, 8000);
    if (first && first.unref) first.unref();
    timer = setIntervalFn(tick, EVERY_MS);
    if (timer && timer.unref) timer.unref();
  }
  function stop() { if (timer) clearIntervalFn(timer); timer = null; }
  return { read: live.read, recent: live.recent, start, stop, tick };
}

module.exports = { create, init, parseProbe, memoryCritical, SCRIPT, FILE, KEEP, TTL_MS, EVERY_MS, HIDDEN_LIMIT_MS };
