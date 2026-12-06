import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sparkOf, build, trends, pickHogs, folderLabel, historySample, UNREADABLE, HOG_TTL_MS, median, memoryOf, startupOf, localStamp, normalizeHistory } from './pc-health.mjs';

const NOW = Date.parse('2026-10-26T12:00:00Z');
const HOME = 'C:\\Users\\tester';
const raw = (o = {}) => ({
  cpuLoad: 10, cpuName: 'Placeholder CPU 8-Core', cpuCores: 16, cpuMHz: 3200,
  memTotalKB: 16 * 1024 * 1024, memFreeKB: 4 * 1024 * 1024,
  gpuName: 'Placeholder dGPU', gpuVramGB: 4, gpuDriverDate: '2026-07-02', gpuDriverDays: 100,
  gpus: [
    { name: 'Placeholder dGPU', vramGB: 8, vramSource: 'registry', driverDate: '2026-07-02', driverDays: 100, width: null, height: null, hz: null },
    { name: 'Placeholder iGPU', vramGB: 0.5, vramSource: 'registry', driverDate: '2025-12-11', driverDays: 320, width: 1920, height: 1080, hz: 144 },
  ],
  gpuLive: { name: 'Placeholder dGPU', tempC: 50, loadPct: 3, memUsedMB: 512, memTotalMB: 8192, powerW: 12.5, powerLimitW: null, clockMHz: 210, pstate: 'P8' },
  topRam: [{ name: 'app-a', count: 20, mb: 3072 }, { name: 'app-b', count: 2, mb: 900 }],
  topCpu: [{ name: 'app-a', pct: 160 }, { name: 'app-b', pct: 16 }],
  diskFreeGB: 40, diskTotalGB: 475, diskCount: 1,
  storage: { name: 'Placeholder NVMe', media: 'SSD', bus: 'NVMe', health: 'Healthy', sizeGB: 477 },
  hogs: [{ path: HOME + '\\Downloads', gb: 10.5 }, { path: HOME + '\\AppData\\Local\\Cache', gb: 22.4 }], hogsPartial: true, recycleGB: 0.02,
  startupCount: 2, startupItems: ['App One', 'App Two'],
  memSamples: [{ availMB: 4000, commitPct: 60 }, { availMB: 4200, commitPct: 61 }, { availMB: 4100, commitPct: 60 }],
  updateDays: 10, rebootPending: false, tempGB: 8.5, tempOldGB: 6, pingMs: 14,
  net: { adapter: 'Placeholder Wi-Fi', wireless: true, linkMbps: 287 },
  battery: 39, plugged: true, runtimeMin: null, powerPlan: 'High performance', uptimeHrs: 12,
  ...o,
});
const run = (m, ctx = {}) => build(m, { hist: [], nowMs: NOW, home: HOME, systemDrive: 'C:', ...ctx });
const organ = (r, id) => r.organs.find((o) => o.id === id);

test('VRAM stays the real size, on the Readings side; the graphics organ is the live temperature of the pinned adapter', () => {
  const r = run(raw());
  assert.equal(r.host.vramGB, 8);
  assert.equal(organ(r, 'gpu').value, 50);
  assert.equal(organ(r, 'gpu').unit, '°C');
  assert.match(organ(r, 'gpu').diagnosis, /Placeholder dGPU · 50 °C now/);
  assert.match(organ(r, 'gpu').diagnosis, /also Placeholder iGPU \(0\.5 GB\)/);
  assert.equal(r.detail.gpus[0].vramGB, 8);
});

test('without the gpus list the old single-GPU fields still work', () => {
  const r = run(raw({ gpus: undefined, gpuLive: null }));
  assert.equal(organ(r, 'gpu').value, null);
  assert.equal(organ(r, 'gpu').status, 'grace');
  assert.equal(r.host.vramGB, 4);
});

test('per-process CPU is shown as a share of the whole CPU', () => {
  const r = run(raw());
  assert.deepEqual(r.detail.topCpu.map((p) => p.pct), [10, 1]); // 160% of one core / 16 threads
  assert.match(organ(r, 'cpu').diagnosis, /busiest: app-a \(10%\)/);
});

test('one-item arrays from ConvertTo-Json are accepted (storage came as an object)', () => {
  const r = run(raw());
  assert.equal(r.detail.storage.length, 1);
  assert.equal(r.detail.storage[0].health, 'Healthy');
});

test('disk hogs are labelled from home, sorted biggest first, and say when partial', () => {
  const r = run(raw());
  assert.deepEqual(r.detail.hogs.items.map((h) => h.label), ['AppData\\Local\\Cache', 'Downloads']);
  assert.equal(r.detail.hogs.partial, true);
  assert.equal(r.detail.hogs.fresh, true);
  assert.match(organ(r, 'disk').diagnosis, /biggest folder measured so far \(partial list[^)]*\): AppData\\Local\\Cache \(22\.4 GB\)/);
});

test('a skipped hog measurement falls back to the cache, marked not fresh', () => {
  const cache = { at: new Date(NOW - 3600e3).toISOString(), partial: false, items: [{ path: HOME + '\\Videos', gb: 50 }] };
  const h = pickHogs({ hogs: null }, cache, NOW, HOME);
  assert.equal(h.fresh, false);
  assert.equal(h.items[0].label, 'Videos');
  assert.equal(pickHogs({ hogs: null }, { ...cache, at: new Date(NOW - HOG_TTL_MS * 5).toISOString() }, NOW, HOME), null);
  assert.equal(pickHogs({ hogs: null }, null, NOW, HOME), null);
});

test('folderLabel keeps paths outside home whole', () => {
  assert.equal(folderLabel('D:\\Games', HOME), 'D:\\Games');
  assert.equal(folderLabel(HOME + '\\.cache', HOME), '.cache');
});

test('battery organ: fine when plugged in, warns low and unplugged', () => {
  assert.equal(organ(run(raw()), 'battery').status, 'grace');
  assert.equal(organ(run(raw({ battery: 15, plugged: false, runtimeMin: 75 })), 'battery').status, 'blood');
  assert.match(organ(run(raw({ battery: 15, plugged: false, runtimeMin: 75 })), 'battery').diagnosis, /about 1 h 15 min left/);
  assert.equal(organ(run(raw({ battery: null })), 'battery'), undefined);
});

test('a pending restart is the restart organ\'s, not the updates organ\'s', () => {
  const r = run(raw({ rebootPending: true, uptimeHrs: 300.9 }));
  assert.equal(organ(r, 'restart').status, 'ember');
  assert.equal(organ(r, 'restart').value, 12); // floor of 12.5 days
  assert.match(organ(r, 'restart').diagnosis, /restart is pending.*up 12 days/);
  assert.equal(organ(r, 'updates').status, 'grace');
  assert.equal(organ(run(raw()), 'restart').status, 'grace');
  assert.equal(organ(run(raw({ rebootPending: null })), 'restart').status, 'grace');
});

test('every fix keeps the danger field main.js whitelists on', () => {
  const r = run(raw());
  for (const o of r.organs) for (const f of o.fixes) assert.ok(['safe', 'caution', 'admin'].includes(f.danger), o.id + ' ' + f.title);
  assert.equal(organ(r, 'temp').fixes[0].danger, 'caution');
  assert.equal(organ(r, 'network').fixes[1].danger, 'admin');
});

test('detail lists what cannot be read without admin, honestly', () => {
  assert.deepEqual(run(raw()).detail.unreadable, UNREADABLE);
});

test('trends compare today with the previous 7-day average, and say so', () => {
  const hist = [
    { at: '2026-10-19T11:00:00', diskFreeGB: 49.6, ram: 70, temp: 7.5, gpuTempC: 45 }, // 7 days and 1 h back: outside the window
    { at: '2026-10-22T12:00:00', diskFreeGB: 46, ram: 80, memAvailMB: 4000, tempOldGB: 5, gpuTempC: 60 },
    { at: '2026-10-24T12:00:00', diskFreeGB: 44, ram: 90, memAvailMB: 2000, tempOldGB: 5.4, gpuTempC: 50 },
    { at: '2026-10-25T12:00:00', diskFreeGB: 42, ram: 70, memAvailMB: 6000, tempOldGB: 5.2, gpuTempC: 55 },
  ];
  const t = trends(hist, { diskFreeGB: 40, ram: 85, tempOldGB: 6.5, gpuTempC: 52 }, NOW, '2026-10-26T12:00:00');
  const byId = Object.fromEntries(t.map((x) => [x.id, x]));
  assert.match(byId.disk.text, /Disk free is 4 GB below the 3-check average of the last 7 days \(44 → 40 GB\)/);
  assert.equal(byId.disk.bad, true);
  assert.match(byId.ram.text, /Memory in use is 85% against the 3-check average of the last 7 days of 80% \(peak 90%\)/);
  assert.match(byId.temp.text, /Old temp files are 1.3 GB above/);
  assert.match(byId.gputemp.text, /GPU ran 50–60 °C across 4 checks this week/);
  assert.deepEqual(trends([], { diskFreeGB: 40, tempOldGB: 1 }, NOW, '2026-10-26T12:00:00'), []);
});

test('trends and sparklines skip history rows written with the older memory and temp measures', () => {
  const old = (d) => ({ at: '2026-10-' + d + 'T12:00:00', ram: 90, temp: 20 });   // older rows: free-pages memory, total temp
  const hist = [old('21'), old('22'), old('23'), old('24'), { at: '2026-10-25T12:00:00', ram: 40, memAvailMB: 9000, tempOldGB: 1 }];
  const t = trends(hist, { ram: 40, tempOldGB: 6 }, NOW, '2026-10-26T12:00:00');
  assert.equal(t.find((x) => x.id === 'ram'), undefined, 'one new-measure row is not enough for a memory trend');
  assert.equal(t.find((x) => x.id === 'temp'), undefined, 'older total-temp rows must not set the temp average');
  assert.deepEqual(sparkOf(hist, 'ram', 40), [40, 40]);
  assert.deepEqual(sparkOf(hist, 'tempOldGB', 6), [1, 6]);
  assert.deepEqual(sparkOf(hist, 'diskFreeGB', 5), [5]);
});

test('the history sample carries the new trend keys', () => {
  const m = raw();
  const s = historySample(run(m), m);
  assert.equal(s.gpuTempC, 50);
  assert.equal(s.battery, 39);
  assert.equal(s.gpuDriverDays, 100);
  assert.equal(s.diskFreeGB, 40);
  assert.equal(s.tempOldGB, 6);
  assert.equal(s.memAvailMB, 4100);
  assert.equal(s.at, run(m).scanned_at);
});

test('memory: used is total minus AVAILABLE, from the median of three samples, graded on available or commit', () => {
  const r = run(raw({ memSamples: [{ availMB: 9000, commitPct: 70 }, { availMB: 800, commitPct: 70 }, { availMB: 900, commitPct: 70 }] }));
  assert.equal(organ(r, 'ram').value, 95); // median 900 MB available of 16384 MB
  assert.equal(organ(r, 'ram').status, 'blood');
  assert.match(organ(r, 'ram').diagnosis, /in use/);
  assert.doesNotMatch(organ(r, 'ram').diagnosis, /committed/);
  assert.equal(r.detail.memory.samples, 3);
  assert.equal(memoryOf(raw({ memSamples: [{ availMB: 5000, commitPct: 95 }] })).status, 'blood'); // commit over 90
  assert.equal(memoryOf(raw({ memSamples: [{ availMB: 1500, commitPct: 50 }] })).status, 'ember');
  assert.equal(memoryOf(raw({ memSamples: [{ availMB: 4000, commitPct: 50 }] })).status, 'grace');
  // an older blob with one free-pages read still shapes
  assert.equal(memoryOf(raw({ memSamples: undefined })).availMB, 4096);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 10]), 2.5);
  assert.equal(median([]), null);
});

test('startup: only ENABLED entries are counted; switched-off ones are listed apart', () => {
  const m = raw({
    startupCommands: [
      { name: 'App One', location: 'HKU\\S-1-5-21-0\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' },
      { name: 'App Two', location: 'HKU\\S-1-5-21-0\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' },
      { name: 'Machine Tool', location: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' },
      { name: 'Folder Item', location: 'Startup' },
      { name: 'Shared Item', location: 'Common Startup' },
    ],
    startupApproved: [
      { scope: 'hkcu', kind: 'run', name: 'App One', flag: 3 },       // switched off
      { scope: 'hkcu', kind: 'run', name: 'App Two', flag: 2 },       // on
      { scope: 'hklm', kind: 'run', name: 'Machine Tool', flag: 7 },  // switched off
      { scope: 'hkcu', kind: 'folder', name: 'Folder Item.lnk', flag: 3 },
      { scope: 'hkcu', kind: 'run', name: 'Shared Item', flag: 3 },   // wrong scope and kind: does not apply to the common folder
    ],
  });
  const su = startupOf(m);
  assert.deepEqual(su.enabled, ['App Two', 'Shared Item']);
  assert.deepEqual(su.disabled, ['App One', 'Folder Item', 'Machine Tool']);
  const r = run(m);
  assert.equal(organ(r, 'startup').value, 2);
  assert.match(organ(r, 'startup').diagnosis, /2 enabled programs.*\(3 more are switched off\)/);
  assert.deepEqual(r.detail.startupApps, ['App Two', 'Shared Item']);
  assert.deepEqual(r.detail.startup.disabled, ['App One', 'Folder Item', 'Machine Tool']);
  // an entry with no switch recorded is enabled (Windows' own default)
  assert.deepEqual(startupOf({ startupCommands: [{ name: 'Lone', location: 'HKU\\X\\Run' }], startupApproved: [] }).enabled, ['Lone']);
  // an older blob without the raw facts says it was not checked
  const old = startupOf({ startupItems: ['A', 'B'] });
  assert.equal(old.joined, false);
  assert.equal(old.enabled.length, 2);
});

test('the pinned GPU is the NVIDIA adapter by name, whatever the VRAM; peak is within 7 days with its date; bad from 90', () => {
  const hist = [
    { at: '2026-10-10T10:00:00', gpuTempC: 95 },  // older than 7 days: not the peak
    { at: '2026-10-22T10:00:00', gpuTempC: 71 },
  ];
  const m = raw({ gpus: [
    { name: 'Placeholder iGPU', vramGB: 12, vramSource: 'registry', driverDate: null, driverDays: 5 },
    { name: 'NVIDIA Placeholder Laptop GPU', vramGB: 6, vramSource: 'registry', driverDate: '2026-07-02', driverDays: 100 },
  ], gpuLive: { name: 'NVIDIA Placeholder Laptop GPU', tempC: 82, loadPct: 1, memUsedMB: 100, memTotalMB: 6144, powerW: 5, powerLimitW: null, clockMHz: 200, pstate: 'P8' } });
  const r = run(m, { hist });
  assert.equal(r.detail.gpuPinned, true);
  assert.match(organ(r, 'gpu').diagnosis, /^NVIDIA Placeholder Laptop GPU · 82 °C now/);
  assert.equal(organ(r, 'gpu').status, 'ember');
  assert.deepEqual(r.detail.gpuPeak, { c: 82, at: r.scanned_at });
  assert.deepEqual(organ(r, 'gpu').spark, [95, 71, 82]); // the sparkline is the temperature history
  const hot = run(raw({ gpuLive: { ...raw().gpuLive, tempC: 90 } }));
  assert.equal(organ(hot, 'gpu').status, 'blood');
  const earlier = run(m, { hist: [{ at: '2026-10-24T10:00:00', gpuTempC: 88 }] });
  assert.deepEqual(earlier.detail.gpuPeak, { c: 88, at: '2026-10-24T10:00:00' });
  assert.match(organ(earlier, 'gpu').diagnosis, /hottest this week 88 °C on 2026-10-24/);
});

test('battery: full-charge capacity is recorded and compared with the first reading', () => {
  const hist = [{ at: '2026-09-01T10:00:00', batteryFullWh: 50 }, { at: '2026-10-01T10:00:00', batteryFullWh: 48 }];
  const r = run(raw({ battFullmWh: 45000, battDesignmWh: 52000 }), { hist });
  assert.equal(r.detail.battery.fullChargeWh, 45);
  assert.equal(r.detail.battery.designWh, 52);
  assert.equal(r.detail.battery.firstFullChargeWh, 50);
  assert.equal(r.detail.battery.changePct, -10);
  assert.match(organ(r, 'battery').diagnosis, /full charge holds 45 Wh of 52 Wh new \(-10% since the first reading\)/);
  assert.equal(r.detail.unreadable.includes('Battery wear'), false);
  assert.equal(historySample(r, raw()).batteryFullWh, 45);
  // no earlier reading: no change is claimed
  assert.equal(run(raw({ battFullmWh: 45000 })).detail.battery.changePct, null);
  // Windows reports nothing: the honest static list stays
  assert.equal(run(raw()).detail.unreadable.includes('Battery wear'), true);
});

test('disk: the fixed rows come first and are never cut by the size floor; a partial list is called partial', () => {
  const m = raw({ hogs: [
    { path: HOME + '\\Videos', gb: 30, fixed: false },
    { path: HOME + '\\AppData\\Local', gb: 90, fixed: true },
    { path: HOME + '\\AppData\\Roaming', gb: 0.1, fixed: true },
    { path: 'C:\\Program Files', gb: 12, fixed: true },
  ], hogsPartial: false });
  const r = run(m);
  assert.deepEqual(r.detail.hogs.items.map((h) => h.label), ['AppData\\Local', 'AppData\\Roaming', 'C:\\Program Files', 'Videos']);
  assert.deepEqual(r.detail.hogs.items.map((h) => h.fixed), [true, true, true, false]);
  assert.match(organ(r, 'disk').diagnosis, /biggest folder: Videos \(30 GB\)\./);
  assert.doesNotMatch(organ(r, 'disk').diagnosis, /partial/);
  assert.match(organ(run({ ...m, hogsPartial: true }), 'disk').diagnosis, /partial list/);
  assert.doesNotMatch(organ(run({ ...m, hogs: null }), 'disk').diagnosis, /biggest folder/);
});

test('temp: graded by the files older than 7 days and by free space; an unreadable root is named; the fix keeps recent files', () => {
  const calm = run(raw({ tempGB: 9, tempOldGB: 0.4 }));
  assert.equal(organ(calm, 'temp').status, 'grace');
  assert.equal(organ(calm, 'temp').value, 0.4);
  assert.equal(organ(calm, 'temp').unit, 'GB old');
  assert.equal(organ(run(raw({ tempOldGB: 9, diskFreeGB: 40 })), 'temp').status, 'blood'); // 9 GB old and 22% of the free space
  assert.equal(organ(run(raw({ tempOldGB: 3, diskFreeGB: 40 })), 'temp').status, 'ember'); // 7.5% of the free space
  const r = run(raw({ tempOldGB: 9, diskFreeGB: 40, tempUnreadable: ['C:\\Windows\\Temp'] }));
  assert.match(organ(r, 'temp').diagnosis, /could not read: C:\\Windows\\Temp/);
  assert.deepEqual(r.detail.temp.unreadable, ['C:\\Windows\\Temp']);
  const fix = organ(r, 'temp').fixes[0];
  assert.match(fix.command, /LastWriteTime -lt \(Get-Date\)\.AddDays\(-7\)/);
  assert.equal(fix.danger, 'caution');
});

test('one local clock: date and time from the same zone with the offset; history sorted and one row per run', () => {
  const st = localStamp(Date.parse('2026-10-26T23:30:00Z'), 60); // UTC+1: already the 27th locally
  assert.equal(st.local, '2026-10-27T00:30:00');
  assert.equal(st.day, '2026-10-27');
  assert.equal(st.offset, '+01:00');
  assert.equal(st.utc, '2026-10-26T23:30:00.000Z');
  assert.equal(localStamp(Date.parse('2026-10-26T12:00:00Z'), -330).offset, '-05:30');
  const r = run(raw(), { tzOffsetMin: 60 });
  assert.equal(r.scanned_at, '2026-10-26T13:00:00');
  assert.equal(r.scanned_at_offset, '+01:00');
  assert.equal(r.scanned_at_utc, '2026-10-26T12:00:00.000Z');
  const rows = normalizeHistory([{ at: '2026-10-17T00:01:00', v: 1 }, { at: '2026-10-16T22:18:06', v: 2 }, { at: '2026-10-17T00:01:00', v: 3 }, { at: 'junk' }, null]);
  assert.deepEqual(rows.map((x) => x.at), ['2026-10-16T22:18:06', '2026-10-17T00:01:00']);
  assert.equal(rows[1].v, 3);
});

test('organs are kinds: the actionable ones are issues, CPU and network are readings that never grade', () => {
  const r = run(raw({ cpuLoad: 99, pingMs: null }));
  assert.deepEqual(r.organs.map((o) => o.id), ['restart', 'ram', 'disk', 'gpu', 'battery', 'startup', 'temp', 'updates', 'cpu', 'network']);
  assert.equal(organ(r, 'cpu').kind, 'reading');
  assert.equal(organ(r, 'network').kind, 'reading');
  assert.equal(organ(r, 'cpu').status, 'grace');
  assert.equal(organ(r, 'network').status, 'grace');
  assert.equal(organ(r, 'ram').kind, 'issue');
  for (const o of r.organs) assert.ok(typeof o.teaching === 'string' && !/!|…|joke|lint|parade/i.test(o.teaching), o.id);
});


test('probe output as ConvertTo-Json writes it: one-item lists arrive as bare objects, and the script emits every field the shaper reads', async () => {
  const wire = JSON.parse(JSON.stringify(raw({
    memSamples: { availMB: 700, commitPct: 55 },
    startupCommands: { name: 'Solo', location: 'HKU\\X\\Run' }, startupApproved: { scope: 'hkcu', kind: 'run', name: 'Solo', flag: 3 },
    tempUnreadable: 'C:\\Windows\\Temp',
  })));
  const r = run(wire);
  assert.equal(r.detail.memory.samples, 1);
  assert.equal(organ(r, 'ram').status, 'blood');
  assert.deepEqual(r.detail.startup, { enabled: [], disabled: ['Solo'], unknown: [] });
  assert.deepEqual(r.detail.temp.unreadable, ['C:\\Windows\\Temp']);
  // the script and the shaper agree on the field names (the script itself is not run in a test)
  const { readFileSync } = await import('node:fs');
  const ps = readFileSync(new URL('../pc-health.ps1', import.meta.url), 'utf8');
  for (const f of ['memSamples', 'startupCommands', 'startupApproved', 'tempOldGB', 'tempUnreadable', 'battFullmWh', 'battDesignmWh', 'fixed = $true']) assert.ok(ps.includes(f), f);
  assert.ok(ps.indexOf('$memSamples = @()') < ps.indexOf('function Size-Of'), 'memory is sampled before any folder sizing');
});
