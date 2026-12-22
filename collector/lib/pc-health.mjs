// PC-HEALTH shaping — pure. Turns the raw probe blob from pc-health.ps1 into the Med-Bay
// contract (organs with status / diagnosis / teaching / curated fixes) plus the `detail`
// and `trends` blocks the System › Machine screen renders. No I/O: collector/pc-health.mjs
// runs the probes, owns the history file and writes data/pc-health.json.
// Batch 12 dish 4 (CONTRACT.md "a Machine section worth opening"): memory from AVAILABLE memory (median of three samples),
// startup counted only when enabled, restart as its own organ, the NVIDIA adapter pinned by name, battery full charge,
// fixed disk rows, temp graded by age, one local clock, trends against the previous 7-day average.

export const HIST_MAX = 96;           // rolling samples (~a week of scans plus Re-examines)
export const HOG_TTL_MS = 6 * 3600e3; // the disk breakdown is re-measured at most every 6 h
// What an unelevated probe cannot read on Windows — shown as such instead of guessed.
export const UNREADABLE = [
  'Armoury Crate mode (Silent / Performance / Turbo)',
  'Battery wear',
  'SSD wear and temperature',
  'CPU temperature',
];
export const MEM_CRITICAL_MB = 1024;  // available memory under this is critical
export const MEM_WATCH_MB = 2048;
export const GPU_WATCH_C = 80;
export const GPU_BAD_C = 90;          // "bad from 90"
export const TEMP_AGE_DAYS = 7;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const arr = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []); // ConvertTo-Json unwraps 1-item arrays
const list = (v) => (typeof v === 'string' ? [v] : arr(v)); // a one-item list of strings arrives as a bare string
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const DAY = 864e5;

// status tiers by ascending badness: grace (fine) → ember (watch it) → blood (act)
export const tier = (v, ember, blood, invert = false) => {
  if (v == null || Number.isNaN(v)) return 'grace';
  if (invert) return v >= ember ? 'grace' : v >= blood ? 'ember' : 'blood';
  return v <= ember ? 'grace' : v <= blood ? 'ember' : 'blood';
};

export const median = (xs) => {
  const v = arr(xs).filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
};
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

// deterministic teaching pick (kept for any caller; the organs no longer use jokes)
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
export const pick = (list, seed) => list[fnv(seed) % list.length];

// Rows written before batch 12 measured memory (free pages, cache counted as used) and temp (everything) differently.
// A row carries the new measure only when it has memAvailMB (memory) or tempOldGB (temp), so those series skip older rows.
const NEW_MEASURE = { ram: 'memAvailMB', tempOldGB: 'tempOldGB' };
export function sparkOf(hist, key, current) {
  const gate = NEW_MEASURE[key];
  const series = arr(hist).filter((h) => !gate || (h && num(h[gate]) != null)).map((h) => h && h[key]).filter((v) => typeof v === 'number');
  if (typeof current === 'number') series.push(current);
  return series.slice(-24);
}

// ---- one local clock -----------------------------------------------------------------------------
const p2 = (n) => String(n).padStart(2, '0');
// the local wall-clock stamp for an instant, given the zone's offset in minutes EAST of UTC. Date and time come from the same clock.
export function localStamp(nowMs, offsetMin = 0) {
  const off = Number.isFinite(offsetMin) ? Math.round(offsetMin) : 0;
  const d = new Date(nowMs + off * 60000);
  const day = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
  const time = `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`;
  const a = Math.abs(off);
  return { day, local: day + 'T' + time, offset: (off < 0 ? '-' : '+') + p2(Math.floor(a / 60)) + ':' + p2(a % 60), utc: new Date(nowMs).toISOString() };
}
// history rows sorted by their local stamp, one per run (two rows with the same `at` are one run: the later wins)
export function normalizeHistory(hist) {
  const byAt = new Map();
  for (const h of arr(hist)) if (h && typeof h === 'object' && typeof h.at === 'string' && Date.parse(h.at) > 0) byAt.set(h.at, h);
  return [...byAt.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}
// a zone-less local stamp as comparable ms (read as UTC, so two local stamps compare right against each other)
const stampMs = (at) => Date.parse(String(at).length <= 19 ? at + 'Z' : at);

// a home-relative label for a folder path: C:\Users\me\AppData\Local\Docker → AppData\Local\Docker
export function folderLabel(p, home) {
  const s = String(p || '');
  if (home && s.toLowerCase().startsWith(String(home).toLowerCase() + '\\')) return s.slice(String(home).length + 1);
  return s;
}

// which hog list to show: this run's (when it measured), else the cached one while it is fresh.
// The fixed rows (AppData\Local, AppData\Roaming, Program Files, Windows) come first in the order they were sized; the rest, biggest first.
export function pickHogs(m, cache, nowMs, home) {
  const measured = m.hogs != null; // an array (or a 1-item object from ConvertTo-Json); null = not measured this run
  const src = measured ? { at: new Date(nowMs).toISOString(), partial: !!m.hogsPartial, items: arr(m.hogs) }
    : cache && Date.parse(cache.at) > nowMs - HOG_TTL_MS * 4 ? cache : null; // a stale cache still beats nothing; its age is shown
  if (!src) return null;
  const all = arr(src.items).filter((h) => h && num(h.gb) != null && h.path)
    .map((h) => ({ path: String(h.path), label: folderLabel(h.path, home), gb: h.gb, fixed: h.fixed === true }));
  const fixed = all.filter((h) => h.fixed);
  const rest = all.filter((h) => !h.fixed).sort((a, b) => b.gb - a.gb).slice(0, 12);
  return { at: src.at, partial: !!src.partial, items: [...fixed, ...rest], fresh: measured };
}

// ---- memory: median of the samples taken before the folder sizing ---------------------------------
export function memoryOf(m) {
  const totalMB = m.memTotalKB ? m.memTotalKB / 1024 : 0;
  const samples = arr(m.memSamples).filter((s) => s && num(s.availMB) != null);
  const availMB = samples.length ? median(samples.map((s) => s.availMB)) : m.memFreeKB ? m.memFreeKB / 1024 : null; // an older blob: the single free-pages read
  const commitPct = samples.length ? median(samples.map((s) => s.commitPct)) : null;
  const inUsePct = totalMB && availMB != null ? Math.max(0, Math.min(100, Math.round((1 - availMB / totalMB) * 100))) : 0;
  let status = 'grace';
  if (availMB != null && availMB < MEM_CRITICAL_MB || commitPct != null && commitPct > 90) status = 'blood';
  else if (availMB != null && availMB < MEM_WATCH_MB || commitPct != null && commitPct > 80) status = 'ember';
  return { totalGB: Math.round(totalMB / 1024), availMB: availMB == null ? null : Math.round(availMB), inUsePct, commitPct: commitPct == null ? null : Math.round(commitPct), samples: samples.length, status };
}

// ---- startup: the raw entries joined to StartupApproved (first byte: odd = disabled) ---------------
export function startupOf(m) {
  const cmds = arr(m.startupCommands).filter((c) => c && c.name);
  if (!cmds.length) { // an older blob: nothing to join, every listed name counts and is said to be unchecked
    const names = list(m.startupItems).map(String).filter(Boolean);
    return { enabled: names, disabled: [], unknown: [], joined: false };
  }
  const approved = arr(m.startupApproved).filter((a) => a && a.name != null && num(a.flag) != null);
  const find = (scope, kind, name) => {
    const n = String(name).toLowerCase();
    return approved.find((a) => a.scope === scope && a.kind === kind && (String(a.name).toLowerCase() === n || (kind === 'folder' && String(a.name).toLowerCase() === n + '.lnk')));
  };
  const enabled = new Set(), disabled = new Set();
  for (const c of cmds) {
    const loc = String(c.location || '');
    const scope = /^(hklm|common)/i.test(loc) ? 'hklm' : 'hkcu';
    const kind = /^(common )?startup$/i.test(loc.trim()) || /\\startup$/i.test(loc.trim()) ? 'folder' : 'run';
    const hit = find(scope, kind, c.name);
    const name = String(c.name);
    if (hit && (hit.flag & 1) === 1) disabled.add(name); else enabled.add(name);
  }
  for (const n of disabled) if (enabled.has(n)) disabled.delete(n); // the same name switched on somewhere else still launches
  return { enabled: [...enabled].sort(), disabled: [...disabled].sort(), unknown: [], joined: true };
}

// ---- trends: today's reading against the average of the previous 7 days' rows -----------------------
export function trends(hist, cur, nowMs, nowAt) {
  const H = normalizeHistory(hist);
  const nowStamp = nowAt ? stampMs(nowAt) : null;
  // the zone-less rows are local; `nowMs` is real time, so a row counts as "this week" by its own distance from the newest stamp
  const ref = nowStamp != null ? nowStamp : nowMs;
  const week = H.filter((h) => { const t = stampMs(h.at); return t >= ref - 7 * DAY && (nowStamp == null || t < nowStamp); });
  const out = [];
  const win = `the ${week.length}-check average of the last 7 days`;
  const disks = week.map((h) => num(h.diskFreeGB)).filter((v) => v != null);
  if (disks.length >= 1 && num(cur.diskFreeGB) != null) {
    const a = avg(disks), d = r1(cur.diskFreeGB - a);
    if (Math.abs(d) >= 1) out.push({ id: 'disk', dir: d < 0 ? 'down' : 'up', bad: d < 0, text: `Disk free is ${Math.abs(d)} GB ${d < 0 ? 'below' : 'above'} ${win} (${r1(a)} → ${cur.diskFreeGB} GB)` });
    else out.push({ id: 'disk', dir: 'flat', bad: false, text: `Disk free is in line with ${win} (${cur.diskFreeGB} GB)` });
  }
  const rams = week.filter((h) => num(h.memAvailMB) != null).map((h) => num(h.ram)).filter((v) => v != null);   // only rows with the new memory measure
  if (rams.length >= 3 && num(cur.ram) != null) {
    const a = Math.round(avg(rams));
    out.push({ id: 'ram', dir: cur.ram > a + 5 ? 'up' : cur.ram < a - 5 ? 'down' : 'flat', bad: cur.ram >= 85 && a >= 80, text: `Memory in use is ${cur.ram}% against ${win} of ${a}% (peak ${Math.max(...rams)}%)` });
  }
  const temps = week.map((h) => num(h.tempOldGB)).filter((v) => v != null);   // old-file rows only; the older total is a different quantity
  if (temps.length >= 3 && num(cur.tempOldGB) != null) {
    const a = avg(temps), d = r1(cur.tempOldGB - a);
    if (d >= 0.5) out.push({ id: 'temp', dir: 'up', bad: true, text: `Old temp files are ${d} GB above ${win}` });
  }
  const gt = week.map((h) => num(h.gpuTempC)).filter((v) => v != null);
  if (num(cur.gpuTempC) != null) gt.push(cur.gpuTempC);
  if (gt.length >= 2) out.push({ id: 'gputemp', dir: 'flat', bad: Math.max(...gt) >= GPU_BAD_C, text: `GPU ran ${Math.min(...gt)}–${Math.max(...gt)} °C across ${gt.length} checks this week` });
  return out;
}

const gb = (mb) => r1(mb / 1024);
const isNvidia = (name) => /nvidia/i.test(String(name || ''));

export function build(m, ctx) {
  const { hist: rawHist = [], hogCache = null, nowMs = Date.now(), home = '', systemDrive = 'C:', tzOffsetMin = 0 } = ctx || {};
  const stamp = localStamp(nowMs, tzOffsetMin);
  const hist = normalizeHistory(rawHist);
  const mem = memoryOf(m);
  const freeRamGB = mem.availMB == null ? null : r1(mem.availMB / 1024);
  const diskFreePct = m.diskTotalGB ? Math.round((m.diskFreeGB / m.diskTotalGB) * 100) : 0;
  const S = (key, cur) => sparkOf(hist, key, cur);

  const gpus = arr(m.gpus).filter((g) => g && g.name).map((g) => ({ name: String(g.name), vramGB: num(g.vramGB), vramSource: g.vramSource === 'registry' ? 'registry' : 'wmi',
    driverDate: g.driverDate || null, driverDays: num(g.driverDays), width: num(g.width), height: num(g.height), hz: num(g.hz) }));
  const live = m.gpuLive && typeof m.gpuLive === 'object' ? m.gpuLive : null;
  // pinned by name to the discrete NVIDIA adapter; only without one, the biggest by VRAM
  const nvidia = gpus.find((g) => isNvidia(g.name)) || null;
  const primary = nvidia || gpus.slice().sort((a, b) => (b.vramGB || 0) - (a.vramGB || 0))[0] || null;
  const gpuPinned = !!nvidia;
  // nvidia-smi's total is exact; the registry's qwMemorySize is too; WMI's 32-bit field is not (caps at 4 GB)
  const vram = live && num(live.memTotalMB) && primary && (live.name === primary.name || isNvidia(live.name) && gpuPinned) ? gb(live.memTotalMB) : primary ? primary.vramGB : num(m.gpuVramGB);
  const gpuName = primary ? primary.name : m.gpuName || 'Unknown GPU';
  const driverDays = primary ? primary.driverDays : num(m.gpuDriverDays);
  const driverDate = primary ? primary.driverDate : m.gpuDriverDate || null;
  const otherGpus = gpus.filter((g) => g !== primary).map((g) => `${g.name}${g.vramGB != null ? ' (' + g.vramGB + ' GB)' : ''}`);
  const gpuTemp = live && (gpuPinned || !primary || live.name === primary.name) ? num(live.tempC) : null;
  // peak only within the last 7 days, with the day it happened
  const refMs = stampMs(stamp.local);
  const peakRows = hist.filter((h) => num(h.gpuTempC) != null && stampMs(h.at) >= refMs - 7 * DAY);
  if (gpuTemp != null) peakRows.push({ at: stamp.local, gpuTempC: gpuTemp });
  const peakRow = peakRows.reduce((best, h) => (!best || h.gpuTempC > best.gpuTempC ? h : best), null);
  const gpuPeak = peakRow ? { c: peakRow.gpuTempC, at: peakRow.at } : null;

  const topRam = arr(m.topRam).filter((p) => p && p.name && num(p.mb) != null).slice(0, 6).map((p) => ({ name: String(p.name), count: num(p.count) || 1, mb: p.mb }));
  const cores = num(m.cpuCores) || 1;
  // perf counters report % of ONE core; share of the whole CPU is that over the thread count
  const topCpu = arr(m.topCpu).filter((p) => p && p.name && num(p.pct) != null).slice(0, 5).map((p) => ({ name: String(p.name), pct: Math.round(p.pct / cores) }));
  const hogs = pickHogs(m, hogCache, nowMs, home);
  const battery = num(m.battery) != null ? { pct: m.battery, plugged: m.plugged === true, runtimeMin: num(m.runtimeMin) } : null;

  // battery full charge (Wh) now, and its change since the first reading in the history
  const fullWh = num(m.battFullmWh) ? r1(m.battFullmWh / 1000) : null;
  const designWh = num(m.battDesignmWh) ? r1(m.battDesignmWh / 1000) : null;
  const firstRow = hist.find((h) => num(h.batteryFullWh) != null) || null;
  const firstWh = firstRow ? firstRow.batteryFullWh : fullWh;
  const batteryChange = fullWh != null && firstRow && firstRow.batteryFullWh > 0 && stampMs(firstRow.at) < refMs ? r1(((fullWh - firstRow.batteryFullWh) / firstRow.batteryFullWh) * 100) : null;

  const su = startupOf(m);
  const uptimeDays = num(m.uptimeHrs) != null ? Math.floor(m.uptimeHrs / 24) : null;
  const updateDays = num(m.updateDays) != null ? Math.floor(m.updateDays) : null;
  const pending = m.rebootPending === true;

  // temp: graded by the files older than 7 days, and by how much of the free space they are
  const tempTotal = num(m.tempGB) ?? 0;
  const tempOld = num(m.tempOldGB) != null ? m.tempOldGB : tempTotal; // an older blob has only the total
  const tempUnreadable = list(m.tempUnreadable).map(String).filter(Boolean);
  const tempRatio = m.diskFreeGB > 0 ? tempOld / m.diskFreeGB : 0;
  const tempStatus = tempOld >= 8 && (tempRatio >= 0.15 || diskFreePct < 10) ? 'blood' : tempOld >= 2 && (tempRatio >= 0.05 || diskFreePct < 20) ? 'ember' : 'grace';

  // disk: name a biggest folder only with the honest qualifier
  const folders = hogs ? hogs.items.filter((h) => !h.fixed) : [];
  const biggest = folders.slice().sort((a, b) => b.gb - a.gb)[0] || null;
  const biggestText = biggest ? ` · ${hogs.partial ? 'biggest folder measured so far (partial list, the time limit ended the measuring)' : 'biggest folder'}: ${biggest.label} (${biggest.gb} GB)` : '';

  const organs = [
    {
      id: 'restart', kind: 'issue', label: 'Restart', value: uptimeDays, unit: 'days up',
      status: pending ? 'ember' : 'grace', spark: S('uptimeDays', uptimeDays ?? 0),
      diagnosis: m.rebootPending == null ? `Up ${uptimeDays ?? '?'} days · could not tell whether a restart is pending.`
        : pending ? `A restart is pending to finish installing updates · up ${uptimeDays ?? '?'} days.` : `Up ${uptimeDays ?? '?'} days · no restart pending.`,
      teaching: 'Windows applies some updates and driver changes only at the next restart, and a long uptime lets a slow leak build up.',
      fixes: [
        { title: 'Open Windows Update', why: 'Shows what is waiting for a restart and lets you restart when it suits you.', teaching: 'Save your work first; the restart is yours to start.', command: 'Start-Process ms-settings:windowsupdate', danger: 'safe' },
      ],
    },
    {
      id: 'ram', kind: 'issue', label: 'Memory', value: mem.inUsePct, unit: '% in use',
      status: mem.status, spark: S('ram', mem.inUsePct),
      diagnosis: `${freeRamGB ?? '?'} GB available of ${mem.totalGB} GB · ${mem.inUsePct}% in use${mem.commitPct != null ? ` · commit charge ${mem.commitPct}%` : ''}${topRam[0] ? ` · biggest: ${topRam[0].name} (${gb(topRam[0].mb)} GB)` : ''}.`,
      teaching: 'Available memory counts the cache Windows can hand back at once; under 1 GB available, or commit charge over 90%, programs start to stall.',
      fixes: [
        { title: 'Rank the memory eaters', why: 'Top 5 processes by working-set memory.', teaching: 'Closing the biggest one frees the most.', command: 'Get-Process | Sort-Object WS -Descending | Select-Object -First 5 Name, @{N="MB";E={[int]($_.WS/1MB)}}, Id', danger: 'safe' },
      ],
    },
    {
      id: 'disk', kind: 'issue', label: 'Storage', value: m.diskFreeGB, unit: 'GB free',
      status: tier(diskFreePct, 20, 10, true), spark: S('diskFreeGB', m.diskFreeGB),
      diagnosis: `${m.diskFreeGB} GB free of ${m.diskTotalGB} GB on ${systemDrive} · ${diskFreePct}% headroom · ${m.diskCount} drive${m.diskCount === 1 ? '' : 's'}${biggestText}.`,
      teaching: 'Windows needs free room to swap and update; under about 10% free it slows down.',
      fixes: [
        { title: 'Find the biggest folders', why: 'Ranks the top 10 space-eaters in your user profile.', teaching: 'Large caches and build folders are the usual answer.', command: 'Get-ChildItem $env:USERPROFILE -Directory | ForEach-Object { [PSCustomObject]@{ GB = [math]::Round((Get-ChildItem $_.FullName -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum/1GB,1); Path = $_.Name } } | Sort-Object GB -Descending | Select-Object -First 10', danger: 'safe' },
        { title: 'Open Disk Cleanup', why: 'The built-in Windows tool for reclaiming system junk.', teaching: 'It lists what it can remove before it removes anything.', command: 'cleanmgr /d ' + systemDrive, danger: 'safe' },
        { title: 'Open Storage settings', why: 'Windows’ own breakdown of what fills the drive, with cleanup suggestions.', teaching: 'Storage Sense can empty Downloads and the Recycle Bin on a schedule.', command: 'Start-Process ms-settings:storagesense', danger: 'safe' }
      ],
    },
    {
      id: 'gpu', kind: 'issue', label: 'Graphics', value: gpuTemp, unit: '°C',
      status: gpuTemp == null ? 'grace' : gpuTemp >= GPU_BAD_C ? 'blood' : gpuTemp >= GPU_WATCH_C ? 'ember' : 'grace',
      spark: S('gpuTempC', gpuTemp),
      diagnosis: `${gpuName}${gpuTemp != null ? ` · ${gpuTemp} °C now` : ' · temperature not read (nvidia-smi was not found)'}${gpuPeak && gpuPeak.c !== gpuTemp ? ` · hottest this week ${gpuPeak.c} °C on ${gpuPeak.at.slice(0, 10)}` : ''} · driver ${driverDate || 'unknown'}${driverDays != null ? ` (${driverDays}d old)` : ''}${otherGpus.length ? ' · also ' + otherGpus.join(', ') : ''}.`,
      teaching: 'A graphics card that sits at 90 °C or more slows itself down and wears faster; dust and a blocked fan are the usual cause.',
      fixes: [
        { title: 'Check for a newer driver', why: 'Opens Windows Update — GPU vendors ship fixes regularly.', teaching: 'A stale driver is a common cause of crashes after an update.', command: 'Start-Process ms-settings:windowsupdate', danger: 'safe' },
      ],
    },
    {
      id: 'startup', kind: 'issue', label: 'Startup', value: su.enabled.length, unit: 'apps',
      status: tier(su.enabled.length, 8, 16), spark: S('startup', su.enabled.length),
      diagnosis: su.joined ? `${su.enabled.length} enabled program${su.enabled.length === 1 ? '' : 's'} launch when Windows boots${su.disabled.length ? ` (${su.disabled.length} more are switched off)` : ''}.`
        : `${su.enabled.length} startup entries (not checked against the on/off switch in Task Manager).`,
      teaching: 'Each enabled entry adds seconds to the login and memory to the idle machine; switched-off entries cost nothing.',
      fixes: [
        { title: 'Review startup apps', why: 'Opens Task Manager → Startup, where you switch entries off.', teaching: 'If you cannot name what it does, it probably does not need to start with Windows.', command: 'Start-Process taskmgr -ArgumentList "/7"', danger: 'safe' },
        { title: 'List them here', why: 'Dumps every auto-start entry with its command.', teaching: 'Some live in the registry Run keys, not the startup folder.', command: 'Get-CimInstance Win32_StartupCommand | Select-Object Name, Location, Command | Format-Table -AutoSize', danger: 'safe' },
      ],
    },
    {
      id: 'temp', kind: 'issue', label: 'Temp debt', value: tempOld, unit: 'GB old',
      status: tempStatus, spark: S('tempOldGB', tempOld),
      diagnosis: `${tempOld} GB of the ${tempTotal} GB in your temp folders is older than ${TEMP_AGE_DAYS} days${tempUnreadable.length ? ` · could not read: ${tempUnreadable.join(', ')}` : ''}.`,
      teaching: 'Installers and updaters leave files here; only files untouched for a week are safe to count as leftovers.',
      fixes: [
        { title: 'Purge old %TEMP% files (safe)', why: `Deletes only files in your %TEMP% not changed for ${TEMP_AGE_DAYS} days.`, teaching: 'Windows refuses to delete anything in use, and recent files are left alone.', command: `Get-ChildItem $env:TEMP -Recurse -Force -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-${TEMP_AGE_DAYS}) } | Remove-Item -Force -ErrorAction SilentlyContinue`, danger: 'caution' },
      ],
    },
    {
      id: 'updates', kind: 'issue', label: 'Updates', value: updateDays, unit: 'days',
      status: updateDays == null ? 'ember' : tier(updateDays, 30, 90), spark: S('updateDays', updateDays ?? 0),
      diagnosis: updateDays == null ? 'Could not read the update history.' : `Last Windows update landed ${updateDays} days ago.`,
      teaching: 'Unpatched machines are the usual way in for malware.',
      fixes: [
        { title: 'Check for updates', why: 'Opens Windows Update to pull the latest security patches.', teaching: 'Boring, and worth it.', command: 'Start-Process ms-settings:windowsupdate', danger: 'safe' },
      ],
    },
    {
      id: 'cpu', kind: 'reading', label: 'Processor', value: m.cpuLoad, unit: '% load',
      status: 'grace', spark: S('cpu', m.cpuLoad),
      diagnosis: `${m.cpuName} · ${m.cpuCores} threads${num(m.cpuMHz) ? ' · ' + (m.cpuMHz / 1000).toFixed(1) + ' GHz' : ''} · ${m.cpuLoad}% when the scan looked${topCpu[0] && topCpu[0].pct > 0 ? ` · busiest: ${topCpu[0].name} (${topCpu[0].pct}%)` : ''}.`,
      teaching: 'A single load reading taken during a scan says little; it is shown, not graded.',
      fixes: [
        { title: 'Find the CPU hog', why: 'Lists the top 5 processes using your cores right now.', teaching: 'Most often a browser tab or a build.', command: 'Get-Process | Sort-Object CPU -Descending | Select-Object -First 5 Name, CPU, Id', danger: 'safe' },
      ],
    },
    {
      id: 'network', kind: 'reading', label: 'Network', value: m.pingMs, unit: 'ms',
      status: 'grace', spark: S('pingMs', m.pingMs ?? 0),
      diagnosis: m.pingMs == null ? 'No response from 1.1.1.1 — offline, or the ICMP gate is closed.' : `${m.pingMs} ms round-trip to 1.1.1.1${m.net && num(m.net.linkMbps) ? ` · ${m.net.wireless ? 'Wi-Fi' : 'wired'} link ${m.net.linkMbps} Mbps` : ''}.`,
      teaching: 'A ping to one address says little about the connection; it is shown, not graded.',
      fixes: [
        { title: 'Flush the DNS cache', why: 'Clears stale name lookups — fixes "site won\'t load but works on my phone".', teaching: 'A common first step for odd page failures.', command: 'ipconfig /flushdns', danger: 'safe' },
        { title: 'Reset the network stack', why: 'Rebuilds Winsock + TCP/IP when connections misbehave.', teaching: 'Needs a restart after, and admin rights — it will prompt.', command: 'netsh winsock reset', danger: 'admin' },
      ],
    },
  ];
  if (battery) {
    organs.splice(4, 0, {
      id: 'battery', kind: 'issue', label: 'Battery', value: fullWh != null ? fullWh : battery.pct, unit: fullWh != null ? 'Wh full charge' : '%',
      status: battery.plugged ? 'grace' : tier(battery.pct, 40, 20, true), spark: S('batteryFullWh', fullWh),
      diagnosis: `${battery.pct}% · ${battery.plugged ? 'plugged in' : 'on battery'}${battery.runtimeMin ? ` · about ${battery.runtimeMin >= 60 ? Math.floor(battery.runtimeMin / 60) + ' h ' : ''}${battery.runtimeMin % 60} min left` : ''}${fullWh != null ? ` · full charge holds ${fullWh} Wh${designWh ? ' of ' + designWh + ' Wh new' : ''}${batteryChange != null ? ` (${batteryChange > 0 ? '+' : ''}${batteryChange}% since the first reading)` : ''}` : ''}.`,
      teaching: 'Wear shows as the full-charge capacity drifting below the design capacity.',
      fixes: [
        { title: 'Battery report', why: 'Windows writes a full battery health report (design vs. current capacity) to your Documents.', teaching: 'Wear shows up as "full charge capacity" drifting below "design capacity".', command: 'powercfg /batteryreport /output "$env:USERPROFILE\\Documents\\battery-report.html"', danger: 'safe' },
      ],
    });
  }

  const unreadable = UNREADABLE.filter((u) => !(u === 'Battery wear' && fullWh != null));

  const detail = {
    memory: { totalGB: mem.totalGB, availMB: mem.availMB, inUsePct: mem.inUsePct, commitPct: mem.commitPct, samples: mem.samples },
    restart: { pending, uptimeDays, sources: [] },
    startup: { enabled: su.enabled.slice(0, 40), disabled: su.disabled.slice(0, 40), unknown: su.unknown },
    temp: { totalGB: tempTotal, oldGB: tempOld, unreadable: tempUnreadable },
    gpuPeak, gpuPinned,
    gpus, gpuLive: live ? { name: String(live.name || gpuName), tempC: num(live.tempC), loadPct: num(live.loadPct), memUsedMB: num(live.memUsedMB), memTotalMB: num(live.memTotalMB),
      powerW: num(live.powerW), powerLimitW: num(live.powerLimitW), clockMHz: num(live.clockMHz), pstate: live.pstate ? String(live.pstate) : null } : null,
    topRam, topCpu, hogs,
    recycleGB: num(m.recycleGB),
    storage: arr(m.storage).filter((d) => d && d.name).map((d) => ({ name: String(d.name), media: String(d.media || ''), bus: String(d.bus || ''), health: String(d.health || 'Unknown'), sizeGB: num(d.sizeGB) })),
    battery: battery ? { ...battery, fullChargeWh: fullWh, designWh, firstFullChargeWh: firstWh ?? null, firstAt: firstRow ? firstRow.at : null, changePct: batteryChange } : null,
    power: { plan: m.powerPlan ? String(m.powerPlan) : null },
    network: m.net && typeof m.net === 'object' ? { adapter: String(m.net.adapter || ''), wireless: !!m.net.wireless, linkMbps: num(m.net.linkMbps) } : null,
    displays: gpus.filter((g) => g.width && g.height).map((g) => ({ gpu: g.name, width: g.width, height: g.height, hz: g.hz })),
    rebootPending: pending,
    startupApps: su.enabled.slice(0, 30),
    uptimeHrs: num(m.uptimeHrs),
    unreadable,
  };

  return {
    scanned_at: stamp.local, scanned_at_utc: stamp.utc, scanned_at_offset: stamp.offset,
    host: { cpu: m.cpuName, ramGB: mem.totalGB, uptimeHrs: m.uptimeHrs, battery: m.battery ?? null, plugged: battery ? battery.plugged : null, gpu: gpuName, vramGB: vram },
    organs,
    detail,
    trends: trends(hist, { diskFreeGB: m.diskFreeGB, ram: mem.inUsePct, tempOldGB: tempOld, gpuTempC: gpuTemp }, nowMs, stamp.local),
  };
}

// the history sample one run appends (keys the sparklines and trends read)
export function historySample(report, m) {
  const organ = (id) => report.organs.find((o) => o.id === id) || {};
  const d = report.detail || {};
  return { at: report.scanned_at, cpu: m.cpuLoad, ram: organ('ram').value, diskFreeGB: m.diskFreeGB, startup: organ('startup').value ?? m.startupCount, temp: m.tempGB, tempOldGB: d.temp ? d.temp.oldGB : null, pingMs: m.pingMs ?? 0,
    updateDays: organ('updates').value ?? m.updateDays ?? 0, gpuDriverDays: num(m.gpuDriverDays) ?? 0,
    gpuTempC: d.gpuLive ? d.gpuLive.tempC : null, battery: d.battery ? d.battery.pct : null, batteryFullWh: d.battery ? d.battery.fullChargeWh : null,
    memAvailMB: d.memory ? d.memory.availMB : null, memCommitPct: d.memory ? d.memory.commitPct : null, uptimeDays: d.restart ? d.restart.uptimeDays : null };
}
